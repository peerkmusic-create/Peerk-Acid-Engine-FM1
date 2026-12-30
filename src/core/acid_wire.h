/* Experimental classroom SysEx 7D / PA / v1. Floats are mapped linearly to 14 bits.
One outstanding transaction. Every set operation is idempotent and echoes the result. */
static void ac_pack_step(uint8_t *d, const AcidStep *s)
{
    d[0] = s->note;
    d[1] = s->gate;
    d[2] = s->accent;
    d[3] = s->slide;
    d[4] = s->repeat;
    d[5] = s->prob;
    for (int k = 0; k < 3; k++)
    {
        d[6 + k * 3] = s->lock[k] & 127;
        d[7 + k * 3] = (s->lock[k] >> 7) & 127;
        d[8 + k * 3] = s->lock[k] >> 14;
    }
}
static void ac_unpack_step(AcidStep *s, const uint8_t *d)
{
    s->note = d[0];
    s->gate = ai_limit(d[1], 0, 2);
    s->accent = !!d[2];
    s->slide = !!d[3];
    s->repeat = ai_limit(d[4], 1, 8);
    s->prob = ai_limit(d[5], 0, 100);
    for (int k = 0; k < 3; k++)
        s->lock[k] = ai_limit(d[6 + 3 * k] + (d[7 + 3 * k] << 7) + (d[8 + 3 * k] << 14), 0, 16384);
}
static const int ac_timbre_ids[] = {ap_cutoff,   ap_resonance, ap_env,        ap_decay,    ap_accent,
                                    ap_slide,    ap_wave,      ap_pulse,      ap_preDrive, ap_postDrive,
                                    ap_feedback, ap_envCurve,  ap_slideCurve, ap_envMemory};
static int ac_wire(const uint8_t *f, unsigned n)
{
    if (n < 5 || f[0] != 0x7d || f[1] != 0x50 || f[2] != 0x41 || f[3] != 1)
        return 0;
    uint8_t reply[144] = {0xf0, 0x7d, 0x50, 0x41, 1};
    unsigned j = 5;
    uint8_t cmd = f[4];
    reply[j++] = cmd + 32;
    if (cmd == 0 && n == 5)
    {
        reply[j++] = 1;
        reply[j++] = 0;
        reply[j++] = ac_bank;
        reply[j++] = ac_live;
        reply[j++] = ac_rev & 127;
        reply[j++] = (ac_rev >> 7) & 127;
        reply[j++] = ac_pos + 1;
        reply[j++] = 0; /* Acid profile in protocol v1. */
        reply[j++] = ac_program < 0 ? 127 : ac_program;
        reply[j++] = ac_lock_sound | (ac_lock_pattern << 1);
    }
    else if ((cmd == 1 || cmd == 2) && n == (cmd == 1 ? 6u : 8u) && f[5] < AP_COUNT)
    {
        int id = f[5];
        if (cmd == 2)
            ac_param(id, f[6] + 128 * f[7]);
        reply[j++] = id;
        reply[j++] = ac.p[id] & 127;
        reply[j++] = ac.p[id] >> 7;
    }
    else if ((cmd == 3 || cmd == 4) && n == (cmd == 3 ? 7u : 22u) && f[5] < 18 && f[6] < 64)
    {
        int b = f[5], i = f[6];
        AcidStep *s = &ac_lane_ptr(b)[i];
        if (cmd == 4)
        {
            ac_unpack_step(s, f + 7);
            ac_rev++;
        }
        reply[j++] = b;
        reply[j++] = i;
        ac_pack_step(reply + j, s);
        j += 15;
    }
    else if (cmd == 5 && n == 6)
    {
        ac_transport(f[5] != 0);
        reply[j++] = ac_live;
    }
    else if ((cmd == 6 || cmd == 19) && n == 7 && f[5] < 18 && f[6] < (cmd == 6 ? 8 : 32))
    {
        reply[j++] = f[5];
        reply[j++] = f[6];
        int count = cmd == 6 ? 8 : 2;
        AcidStep *base = ac_lane_ptr(f[5]) + count * f[6];
        for (int i = 0; i < count; i++)
        {
            ac_pack_step(reply + j, base + i);
            j += 15;
        }
    }
    else if (cmd == 21 && n == 11 && f[5] < AC_SONG_COUNT && f[6] < 4)
    {
        static uint32_t previous = 0xffffffffu;
        uint32_t token = f[7] | (f[8] << 7) | (f[9] << 14) | ((uint32_t)f[10] << 21);
        if (token != previous) {
            ac_lock_sound = f[6] & 1;
            ac_lock_pattern = (f[6] >> 1) & 1;
            ac_factory(f[5]);
            previous = token;
        }
        reply[j++] = f[5];
        for (int k = 7; k <= 10; ++k)
            reply[j++] = f[k];
    }
    else if (cmd == 23 && n == 7 && (f[5] < AC_SONG_COUNT || f[5] == 127) && f[6] < 4)
    {
        ac_program = f[5] == 127 ? -1 : f[5];
        ac_lock_sound = f[6] & 1;
        ac_lock_pattern = f[6] >> 1;
        ac_rev++;
        reply[j++] = f[5];
        reply[j++] = f[6];
    }
    else if (cmd == 7 && n == 6 && f[5] < 8)
    {
        reply[j++] = f[5];
        for (int i = f[5] * 16; i < AP_COUNT && i < (f[5] + 1) * 16; i++)
        {
            reply[j++] = ac.p[i] & 127;
            reply[j++] = ac.p[i] >> 7;
        }
    }
    else if ((cmd == 8 || cmd == 9) && n == (cmd == 8 ? 6u : 35u) && f[5] < 2)
    {
        int b = f[5];
        reply[j++] = b;
        if (cmd == 9)
        {
            ac_valid[b] = !!f[6];
            for (int i = 0; i < 14; i++)
                ac_scene_p[b][ac_timbre_ids[i]] = f[7 + 2 * i] + 128 * f[8 + 2 * i];
            ac_rev++;
        }
        reply[j++] = ac_valid[b];
        for (int i = 0; i < 14; i++)
        {
            unsigned v = ac_scene_p[b][ac_timbre_ids[i]];
            reply[j++] = v & 127;
            reply[j++] = v >> 7;
        }
    }
    else if ((cmd == 10 || cmd == 11) && n == (cmd == 10 ? 5u : 15u))
    {
        for (int k = 0; k < 10; k++)
        {
            unsigned bits = 0;
            for (int b = 0; b < 7 && k * 7 + b < 64; b++)
            {
                int pos = k * 7 + b;
                if (cmd == 11)
                    ac.protect[pos] = !!(f[5 + k] & (1 << b));
                bits |= ac.protect[pos] << b;
            }
            reply[j++] = bits;
        }
        if (cmd == 11)
            ac_rev++;
    }
    else if (cmd == 12 && n == 6 && f[5] < 4)
    {
        reply[j++] = f[5];
        for (int i = 0; i < 32; i++)
            reply[j++] = ac_cc[32 * f[5] + i] + 1;
    }
    else if (cmd == 13 && n == 6 && f[5] <= AP_COUNT)
    {
        ac_learn = (int)f[5] - 1;
        ac_target = ac_learn >= 0 ? ac_learn : ac_target;
        reply[j++] = f[5];
    }
    else if (cmd == 14 && n == 7 && f[5] < 128 && f[6] <= AP_COUNT)
    {
        ac_cc[f[5]] = (int)f[6] - 1;
        reply[j++] = f[5];
        reply[j++] = f[6];
        ac_rev++;
    }
    else if ((cmd == 18 || cmd == 24) && n == 9)
    {
        /* Legacy editor 0.1.5 checks the v1 editing profile literally.
           Command 24 identifies the installed release for the updater. */
        const char *id = cmd == 18 ? "FM-1_731000105" : FELUCCA_ID;
        for (int k = 5; k < 9; ++k)
            reply[j++] = f[k];
        for (unsigned k = 0; id[k]; ++k)
            reply[j++] = id[k];
    }
    else if (cmd == 17 && n == 9)
    {
        if (!ac_panel_ready)
            return 1;
        for (int k = 5; k < 9; k++)
            reply[j++] = f[k];
        const uint32_t ticks[] = {ac_display_cycles, ac_audio_cycles};
        for (int k = 0; k < 2; k++)
            for (int shift = 0; shift < 28; shift += 7)
                reply[j++] = (ticks[k] >> shift) & 127;
    }
    else if (cmd == 16 && n == 10 && f[5] < 2)
    {
        static uint32_t previous = 0xffffffffu;
        static int rc;
        uint32_t token = f[6] | f[7] << 7 | f[8] << 14 | (uint32_t)f[9] << 21;
        if (token != previous)
        {
            rc = ac_generate_saved(f[5]);
            previous = token;
        }
        for (int k = 6; k < 10; k++)
            reply[j++] = f[k];
        reply[j++] = rc;
    }
    else
        return 1;
    if (cmd)
    {
        reply[j++] = ac_rev & 127;
        reply[j++] = (ac_rev >> 7) & 127;
    }
    reply[j++] = 0xf7;
    ota_wire_send(reply, j);
    return 1;
}

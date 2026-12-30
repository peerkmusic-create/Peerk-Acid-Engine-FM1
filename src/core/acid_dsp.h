/* Portable sample engine. Desk and device share parameter IDs, step and lock representation.
   Exp2, sine and tangent tables keep libm out of the audio interrupt. */
#include "acid_dsp_tables.h"
static float ac_exp2(float x)
{
    x = af_limit(x, -24, 20);
    int k = (int)x;
    if (k > x)
        k--;
    float f = (x - k) * 256;
    int i = ai_limit((int)f, 0, 255);
    union
    {
        uint32_t u;
        float f;
    } p = {(uint32_t)(k + 127) << 23};
    return p.f * (ac_pow[i] + (ac_pow[i + 1] - ac_pow[i]) * (f - i));
}
static float ac_sin(float x)
{
    x -= (int)x;
    if (x < 0)
        x += 1;
    float f = x * 256;
    int i = ai_limit((int)f, 0, 255);
    return ac_sine[i] + (ac_sine[i + 1] - ac_sine[i]) * (f - i);
}
static float ac_sat(float x)
{
    x = af_limit(x, -3, 3);
    return x * (27 + x * x) / (27 + 9 * x * x);
}
static float ac_blep(float t, float d)
{
    if (t < d)
    {
        t /= d;
        return t + t - t * t - 1;
    }
    if (t > 1 - d)
    {
        t = (t - 1) / d;
        return t * t + t + t + 1;
    }
    return 0;
}
static float ac_par[AP_COUNT];
static uint32_t ac_cached = ~0u;
static float ac_ph[7][2], ac_fl[2][4], ac_prevf[2], ac_low[2], ac_high[2], ac_dc[2], ac_dn[2], ac_lfo_ph[2],
    ac_env, ac_amp, ac_acc, ac_pitch = 43, ac_target_pitch = 43, ac_vel = .8f;
static uint8_t ac_voice_started;
static int ac_on, ac_glide, ac_was, ac_remaining, ac_total, ac_ser, ac_last_repeat, ac_rheld,
    ac_live_note = -1;
static uint8_t ac_keys[128], ac_chord[128];
static unsigned ac_nchord;
static int ac_keyord[128], ac_pal, ac_clkticks;
static AcidStep ac_now;
static float ac_lockval(int id, int k)
{
    return ac_now.lock[k] && ac_live
               ? acid_specs[id].lo + (acid_specs[id].hi - acid_specs[id].lo) * (ac_now.lock[k] - 1) / 16383.f
               : ac_par[id];
}
static void ac_trigger(int note, int vel, int legato)
{
    ac_voice_started = 1;
    ac_target_pitch = ai_limit(note, 0, 127);
    ac_vel = vel / 127.f;
    if (!legato)
    {
        ac_pitch = ac_target_pitch;
        ac_env = 1 - (ac_par[ap_engineMode] > .5f ? ac_par[ap_envMemory] * ac_env * .4f : 0);
        if (ac_par[ap_phaseReset] > .5f)
            for (int v = 0; v < 7; v++)
                ac_ph[v][0] = ac_ph[v][1] = 0;
    }
    if (vel > 95)
        ac_acc = 1;
    ac_glide = legato;
    ac_on = 1;
}
static void ac_key(int note, int vel)
{
    if (note < 0 || note > 127)
        return;
    if (vel)
    {
        if (ac_live_note < 0)
            ac_nchord = 0;
        ac_keys[note] = vel;
        if (ac_nchord < 128)
        {
            int j = 0;
            while (j < (int)ac_nchord && ac_chord[j] < note)
                j++;
            if (j == (int)ac_nchord || ac_chord[j] != note)
            {
                for (int k = ac_nchord; k > j; k--)
                    ac_chord[k] = ac_chord[k - 1];
                ac_chord[j] = note;
                ac_nchord++;
            }
        }
        ac_keyord[note] = ++ac_pal;
        ac_live_note = note;
        if (ac_arm)
        {
            AcidStep *s = &ac.steps[ac_cursor];
            s->note = ac_int(ap_scaleEnabled) ? ac_snap(note) : note;
            s->gate = 1;
            s->accent = vel > 95;
            ac_cursor = (ac_cursor + 1) % ac_int(ap_length);
            ac_rev++;
        }
        if (!ac_live && !ac_arp && ac_int(ap_mode) != 1)
            ac_trigger(note, vel, 0);
    }
    else
    {
        ac_keys[note] = 0;
        if (note == ac_live_note)
        {
            int top = 0;
            ac_live_note = -1;
            for (int i = 0; i < 128; i++)
                if (ac_keys[i] && ac_keyord[i] > top)
                {
                    top = ac_keyord[i];
                    ac_live_note = i;
                }
            if (!ac_live && !ac_arp)
            {
                if (ac_live_note >= 0)
                    ac_trigger(ac_live_note, ac_keys[ac_live_note], 1);
                else
                    ac_on = 0;
            }
        }
    }
}
static int ac_lane(int k, int n, int dir)
{
    if (n <= 1)
        return 0;
    if (dir == 1)
        return n - 1 - k % n;
    if (dir == 2)
    {
        int j = k % (2 * n - 2);
        return j < n ? j : 2 * n - 2 - j;
    }
    if (dir == 3)
        return ac_hash(k + 303) % n;
    return k % n;
}
static void ac_advance(void)
{
    const float rates[] = {1, .5f, .25f, .125f, .33333333f, .16666667f};
    int n = (int)ac_par[ap_length], dir = (int)ac_par[ap_direction];
    int ix = ac_lane(ac_ser, n, dir);
    AcidStep next = ac_morphed(ix);
    int len = (int)ac_par[ap_accentLength];
    if (len)
        next.accent = ac_morphed(ac_lane(ac_ser, len, dir)).accent;
    len = (int)ac_par[ap_slideLength];
    if (len)
        next.slide = ac_morphed(ac_lane(ac_ser, len, dir)).slide;
    len = (int)ac_par[ap_timbreLength];
    if (len)
    {
        AcidStep t = ac_morphed(ac_lane(ac_ser, len, dir));
        for (int j = 0; j < 3; j++)
            next.lock[j] = t.lock[j];
    }
    ac_remaining = ac_total = (int)(44100 * 60 / ac_par[ap_bpm] * rates[(int)ac_par[ap_rate]] *
                                    (1 + (ac_ser % 2 ? -1 : 1) * ac_par[ap_swing]));
    ac_last_repeat = 0;
    if (ac_arp && !ac_live)
    {
        int notes[128], count = 0;
        for (int i = 0; i < 128; i++)
            if (ac_keys[i])
                notes[count++] = i;
        if (!count && ac_hold)
        {
            count = ac_nchord;
            for (int i = 0; i < count; i++)
                notes[i] = ac_chord[i];
        }
        if (count)
        {
            int j = ac_lane(ac_ser, count * ac_arpoct, ac_arp - 1);
            ac_trigger(notes[j % count] + 12 * (j / count), 100, 0);
            ac_rheld = 1;
        }
        else if (!ac_hold)
            ac_on = ac_rheld = 0;
    }
    else if (!next.gate || ac_hash(ac_ser + 303) % 100 >= next.prob)
        ac_on = 0;
    else if (next.gate == 1)
        ac_trigger(next.note + (int)ac_par[ap_root], next.accent ? 125 : 79, ac_now.slide && ac_on);
    ac_now = next;
    ac_pos = ix;
    ac_ser++;
}
static float ac_lwave(int shape, float ph)
{
    switch (shape)
    {
    case 0:
        return ac_sin(ph);
    case 1:
        return 1 - 4 * af_abs(ph - .5f);
    case 2:
        return 2 * ph - 1;
    case 3:
        return ph < .5f ? 1 : -1;
    case 4:
        return (int)(ac_hash(ac_ser + 17) % 65536) / 32768.f - 1;
    case 5:
        return 1 - 2 * ac_exp2(-11.54f * ph);
    case 6:
        return 1 - 2 * ac_exp2(-23 * ph * ph);
    case 7:
        return ((int)(ph * 8) & 1) ? -1 : 1;
    case 8:
        return 2 * (ph * 4 - (int)(ph * 4)) - 1;
    default:
        return 2 * ph * ph - 1;
    }
}
static float ac_ladder(float x, float *state, float hz, float r, int model)
{
    float h = af_limit(hz / 19845, 0, .98f) * 256;
    int ix = (int)h;
    float g = ac_g[ix] + (ac_g[ix + 1] - ac_g[ix]) * (h - ix);
    float gg[4], gain[4] = {1, .76f, 1.12f, .88f};
    for (int j = 0; j < 4; j++)
    {
        float v = g * (model ? 1 : gain[j]);
        gg[j] = v / (1 + v);
    }
    float a = x;
    for (int p = 0; p < 3; p++)
    {
        float y = a;
        for (int j = 0; j < 4; j++)
            y = state[j] + gg[j] * (ac_sat(y) - state[j]);
        a = .55f * a + .45f * (x - r * (model ? 3.92f : 4.18f) * y);
    }
    for (int j = 0; j < 4; j++)
    {
        float z = !model && j == 1 ? ac_sat(a + .09f) - .08978f : ac_sat(a);
        float dv = (z - state[j]) * gg[j];
        a = state[j] + dv;
        state[j] = af_limit(a + dv, -5, 5);
    }
    return a * (1 + 1.6f * r);
}
static float ac_shape(float x, int type, float bias, float shape)
{
    x += bias;
    switch (type)
    {
    case 1:
        return ac_sat(x * (x >= 0 ? 1 + shape * 3 : .35f + shape * .65f));
    case 2:
        return ac_sin(x * (1 + shape * 3) * .159155f);
    case 3:
        return af_limit(x * (1 + shape * 2), -1, 1);
    case 4:
        return (x < 0 ? -1 : 1) * (1 - ac_exp2(-af_abs(x) * 1.44f / (.25f + shape * .6f)));
    case 5:
    {
        float q = ac_exp2(3 + shape * 9);
        return ac_round(ac_sat(x) * q) / q;
    }
    default:
        return ac_sat(x);
    }
}
static int ac_factor = 1, ac_budget = 8;
static float ac_bend;
static int16_t ac_slice[2][2048] __attribute__((section(".acid_patterns")));
static int ac_slicehead, ac_slicebank, ac_slicelen, ac_sliceplay;
#define AC_PRE_SAMPLES 11026u /* Full-rate 0..250 ms at 44.1 kHz. */
#define AC_TANK_SAMPLES (677 + 797 + 923 + 1073 + 1231 + 1451 + 1663 + 1949)
static unsigned ac_di, ac_ri[8], ac_predi;
static float ac_dlp[2], ac_dhp[2], ac_rdp[8], ac_rlo[2], ac_rhi[2], ac_side;
static void ac_render(int32_t *out, unsigned frames, int master, int16_t *delay, int16_t *reverb,
                      int16_t *pred)
{
    if (ac_cached != ac_rev)
    {
        for (int j = 0; j < AP_COUNT; j++)
            ac_par[j] = ac_val(j);
        if (ac_int(ap_morphEnabled) && ac_valid[0] && ac_valid[1] && ac_int(ap_morphTimbre))
        {
            static const int ids[] = {ap_cutoff,   ap_resonance, ap_env,        ap_decay,    ap_accent,
                                      ap_slide,    ap_wave,      ap_pulse,      ap_preDrive, ap_postDrive,
                                      ap_feedback, ap_envCurve,  ap_slideCurve, ap_envMemory};
            for (unsigned k = 0; k < sizeof ids / sizeof ids[0]; k++)
            {
                int j = ids[k], q = ac_lerp(ac_scene_p[0][j], ac_scene_p[1][j], ac.p[ap_morphAmount]);
                ac_par[j] = acid_specs[j].lo + (acid_specs[j].hi - acid_specs[j].lo) * q / 16383.f;
            }
        }
        ac_cached = ac_rev;
    }
    float *p = ac_par;
    ac_factor = ai_limit(1 << (int)p[ap_quality], 1, ac_budget);
    int voices = (int)p[ap_voices];
    float level = ac_exp2(p[ap_output] / 6.0206f) * master / 4096.f;
    float ratioB = ac_exp2(p[ap_tuneB] / 12), outgain[3], voiceRatio[7], pan[7];
    for (int j = 0; j < 3; j++)
        outgain[j] = ac_exp2(p[ap_lowGain + j] / 6.0206f);
    float normal = 1 / (1 + .38f * (voices - 1));
    for (int v = 0; v < voices; v++)
    {
        float spread = voices > 1 ? 2.f * v / (voices - 1) - 1 : 0;
        voiceRatio[v] =
            ac_exp2((spread * p[ap_detune] + ac_sin(ac_lfo_ph[0] + v * .14f) * p[ap_retro] * .8f) / 1200);
        pan[v] = spread * p[ap_width];
    }
    float mod[6] = {0};
    for (int q = 0; q < 2; q++)
    {
        float rate = ac_exp2(p[ap_lfo1rate + q]) * (p[ap_lfo1sync + q] > .5f ? p[ap_bpm] / 60 : 1);
        ac_lfo_ph[q] += frames * rate / 44100;
        ac_lfo_ph[q] -= (int)ac_lfo_ph[q];
        float ph = ac_lfo_ph[q] + p[ap_lfo1phase + q];
        ph -= (int)ph;
        mod[(int)p[ap_lfo1dest + q]] += ac_lwave((int)p[ap_lfo1shape + q], ph) * p[ap_lfo1depth + q];
    }
    float inten = p[ap_intensity],
          res = af_limit(p[ap_resonance] + inten * p[ap_intRes] + mod[1] * .4f, 0, .985f),
          wet = p[ap_distBypass] > .5f ? 0 : p[ap_distMix];
    const float times[8] = {.125f, .25f, .33333f, .5f, .75f, 1, 1.5f, 2};
    float seconds = p[ap_delaySync] > .5f ? 60 / p[ap_bpm] * times[(int)p[ap_delayTime]]
                                          : .015f + .015f * ac_exp2(p[ap_delayTime]);
    int dl = ai_limit((int)(seconds * 22050), 1, 32765);
    float rv = p[ap_reverbMix], dg[3], bs[3], bi[3];
    int ty[3];
    for (int j = 0; j < 3; j++)
    {
        bs[j] = p[ap_bandShapeLow + j];
        bi[j] = p[ap_bandBiasLow + j] * .6f;
        ty[j] = (int)p[ap_bandTypeLow + j];
    }
    static const int rlen[8] = {677, 797, 923, 1073, 1231, 1451, 1663, 1949};
    float rt[8];
    int tap[8];
    int predelay = ai_limit(ac_round(p[ap_reverbPredelay] * 44100), 0, AC_PRE_SAMPLES - 1);
    float damping = .98f - .86f * p[ap_reverbDamping];
    const float high = af_limit(p[ap_reverbHigh] * .00014f, 0, .96f);
    const float low = af_limit(p[ap_reverbLow] * .00014f, 0, .85f);
    if (rv > 0.00001f)
        for (int j = 0; j < 8; ++j)
        {
            tap[j] = ai_limit((int)(rlen[j] * (.55f + .45f * p[ap_reverbSize]) -
                              p[ap_reverbMod] * (2 + 2 * ac_sin(ac_lfo_ph[1] + j * .13f))), 1, rlen[j]);
            rt[j] = ac_exp2(-9.966f * tap[j] / (44100 * p[ap_reverbDecay]));
        }
    for (unsigned i = 0; i < frames; i++)
    {
        int keyseq = (int)p[ap_mode] == 1 && ac_live_note >= 0;
        int run = (ac_live && (int)p[ap_mode] != 2) || keyseq || (ac_arp && (ac_live_note >= 0 || ac_hold));
        if (!run && ac_was)
        {
            ac_on = 0;
            ac_pos = -1;
        }
        if (run && !ac_was)
        {
            ac_remaining = ac_ser = 0;
            ac_now = ac_blank();
        }
        ac_was = run;
        if (run)
        {
            if ((!ac_clock && ac_remaining <= 0) || (ac_clock && ac_external_step))
            {
                ac_external_step = 0;
                ac_slicelen = ac_slicehead;
                ac_slicebank ^= 1;
                ac_slicehead = ac_sliceplay = 0;
                ac_advance();
            }
            if (ac_total > 0 && ac_remaining > 0)
            {
                int elapsed = ac_total - ac_remaining;
                int r = ac_now.repeat > 0 ? ac_now.repeat : 1;
                int rep = elapsed * r / ac_total;
                if (p[ap_repeatMode] < .5f && r > 1 && rep > ac_last_repeat && ac_now.gate == 1)
                {
                    ac_last_repeat = rep;
                    ac_trigger(ac_now.note + (int)p[ap_root], ac_now.accent ? 125 : 79, 0);
                }
                int next = ac_lane(ac_ser, (int)p[ap_length], (int)p[ap_direction]);
                if (elapsed > ac_total * p[ap_gate] &&
                    ((ac_arp && !ac_live) || (!ac_now.slide && ac.steps[next].gate != 2 && ac_now.gate != 2)))
                    ac_on = 0;
                ac_remaining--;
            }
        }
        ac_amp += ((float)ac_on - ac_amp) / (44100 * (ac_on ? p[ap_attack] : p[ap_release]) + 1);
        ac_env -= ac_env / (44100 * ac_lockval(ap_decay, 1) + 1);
        ac_acc -= ac_acc / (44100 * p[ap_accDecay] + 1);
        ac_pitch += (ac_target_pitch - ac_pitch) /
                    (ac_glide ? 1 + 44100 * p[ap_slide] *
                                        (p[ap_engineMode] > .5f
                                             ? af_limit(1 + (p[ap_slideCurve] - 1) *
                                                                af_abs(ac_target_pitch - ac_pitch) / 12,
                                                        .35f, 2)
                                             : 1)
                              : 1);
        float freq = 440 * ac_exp2((ac_pitch - 69 + ac_bend +
                                    ((int)p[ap_mode] == 1 && ac_live_note >= 0 ? ac_live_note - 60 : 0)) /
                                       12 +
                                   mod[4]);
        float env =
            p[ap_engineMode] > .5f ? ac_env / (p[ap_envCurve] + (1 - p[ap_envCurve]) * ac_env) : ac_env;
        float hz = af_limit(ac_lockval(ap_cutoff, 0) *
                                ac_exp2((p[ap_env] + inten * p[ap_intEnv]) * env +
                                        ac_acc * p[ap_accent] * p[ap_accSweep] * 2 + mod[0] * 4),
                            20, 18000);
        float raw[2] = {0, 0};
        for (int v = 0; v < voices; v++)
        {
            float z = 0;
            for (int b = 0; b < 2; b++)
            {
                float d = af_limit(freq * voiceRatio[v] * (b ? ratioB : 1) / 44100, .00001f, .45f);
                d /= ac_factor;
                float total = 0;
                float ph = ac_ph[v][b];
                for (int oversample = 0; oversample < ac_factor; oversample++)
                {
                    float pw = af_limit(p[ap_pulse] + mod[5] * .2f, .1f, .9f), shift = ph + 1 - pw;
                    shift -= (int)shift;
                    float saw = 2 * ph - 1 - ac_blep(ph, d),
                          sq = (ph < pw ? 1.f : -1.f) + ac_blep(ph, d) - ac_blep(shift, d);
                    total += saw + (sq - saw) * p[ap_wave];
                    ph += d;
                    ph -= (int)ph;
                }
                z += total * (b ? p[ap_oscB] : 1) / ac_factor;
                ac_ph[v][b] = ph;
            }
            raw[0] += z * normal * (1 - pan[v]) * .65f;
            raw[1] += z * normal * (1 + pan[v]) * .65f;
        }
        float drive = ac_lockval(ap_drive, 2) + mod[2] * .5f;
        for (int j = 0; j < 3; j++)
            dg[j] = 1 + 15 * af_limit(p[ap_lowDrive + j] +
                                          (p[ap_engineMode] > .5f ? p[ap_postDrive] : drive) * .4f +
                                          inten * p[ap_intDrive] * .65f,
                                      0, 1.5f);
        for (int c = 0; c < 2; c++)
        {
            float pre = ac_sat(raw[c] * (1 + 4 * (p[ap_engineMode] > .5f ? p[ap_preDrive] : drive))) * .65f;
            if (p[ap_engineMode] > .5f)
                pre = ac_sat(pre + ac_sat(ac_prevf[c]) * p[ap_feedback] * .65f);
            float z = ac_ladder(pre, ac_fl[c], hz, res, (int)p[ap_model]);
            ac_prevf[c] = z;
            z = (z + p[ap_body] * .23f * ac_sin(ac_ph[0][0])) * ac_amp * (.32f + .68f * ac_vel) *
                (1 + ac_acc * p[ap_accent] * .8f);
            ac_low[c] += (z - ac_low[c]) * af_limit(p[ap_loCross] * .00014f, 0, .7f);
            ac_high[c] += (z - ac_high[c]) * af_limit(p[ap_hiCross] * .00013f, 0, .83f);
            float band[3] = {ac_low[c], ac_high[c] - ac_low[c], z - ac_high[c]}, dist = 0;
            for (int j = 0; j < 3; j++)
            {
                float bias = bi[j] + .13f * (p[ap_character] + inten * p[ap_intChar]);
                float effect = ac_shape(band[j] * dg[j] * (.5f + bs[j]), ty[j], bias, bs[j]) -
                               ac_shape(0, ty[j], bias, bs[j]);
                if (!p[ap_solo] || p[ap_solo] == j + 1)
                    dist += effect * outgain[j] / (p[ap_autoGain] > .5f ? 1 + .24f * (dg[j] - 1) : 1);
            }
            raw[c] = z + (dist - z) * wet;
        }
        if (run)
        {
            if (ac_slicehead < 2048)
                ac_slice[ac_slicebank][ac_slicehead++] = (int16_t)(32767 * ac_sat((raw[0] + raw[1]) * .5f));
            if (p[ap_repeatMode] > .5f && ac_now.repeat > 1 && ac_slicelen > 32)
            {
                int len = ai_limit(ac_slicelen / ac_now.repeat, 16, 2048);
                int ix = ac_sliceplay++ % len;
                int edge = ai_limit(ix < len - 1 - ix ? ix : len - 1 - ix, 0, 16);
                raw[0] = raw[1] = ac_slice[1 - ac_slicebank][ix] * (edge / 524288.f);
            }
        }
        float ds[2];
        for (int c = 0; c < 2; c++)
        {
            int span = ai_limit(dl + (p[ap_delayMode] == 2 && c ? dl / 2 : 0) +
                                    (int)(p[ap_delayMod] * 30 * ac_sin(ac_lfo_ph[0] + c * .3f)),
                                1, 32767);
            float y = delay[c * 32768 + ((ac_di / 2 - span) & 32767)] / 32768.f;
            ac_dlp[c] += (y - ac_dlp[c]) * af_limit(p[ap_delayHigh] * .00014f, 0, .95f);
            ac_dhp[c] += (ac_dlp[c] - ac_dhp[c]) * af_limit(p[ap_delayLow] * .00014f, 0, .9f);
            ds[c] = ac_dlp[c] - ac_dhp[c];
        }
        float mid = (ds[0] + ds[1]) * .5f;
        for (int c = 0; c < 2; c++)
        {
            float fb = ds[p[ap_delayMode] == 1 ? 1 - c : c];
            fb += (ac_sat(fb * (1 + 4 * p[ap_delayColour])) - fb) * p[ap_delayColour];
            if (!(ac_di & 1))
                delay[c * 32768 + ((ac_di / 2) & 32767)] =
                    (int16_t)(32767 * ac_sat(raw[c] + fb * p[ap_delayFeedback]));
            raw[c] += (mid + (ds[c] - mid) * p[ap_delayWidth]) * p[ap_delayMix] /
                      (1 + af_abs(raw[c]) * p[ap_duck] * 5);
        }
        ac_di++;
        if (rv > 0.00001f)
        {
            float r[8], sum = 0;
            int off = 0;
            for (int j = 0; j < 8; j++)
            {
                int read = (int)ac_ri[j] - tap[j];
                if (read < 0)
                    read += rlen[j];
                float y = reverb[off + read] / 32768.f;
                ac_rdp[j] += (y - ac_rdp[j]) * damping;
                r[j] = ac_rdp[j];
                sum += r[j];
                off += rlen[j];
            }
            float straight = (raw[0] + raw[1]) * .5f;
            pred[ac_predi] = (int16_t)(ac_sat(straight) * 32767);
            int read = (int)ac_predi - predelay;
            if (read < 0)
                read += AC_PRE_SAMPLES;
            float send = pred[read] / 32768.f;
            if (++ac_predi == AC_PRE_SAMPLES)
                ac_predi = 0;
            off = 0;
            for (int j = 0; j < 8; j++)
            {
                float z = (r[j] - .25f * sum * p[ap_reverbDiffusion]) * rt[j] + send * (j % 2 ? -.22f : .22f);
                reverb[off + ac_ri[j]] = (int16_t)(32767 * ac_sat(z));
                if (++ac_ri[j] == (unsigned)rlen[j])
                    ac_ri[j] = 0;
                off += rlen[j];
            }
            for (int c = 0; c < 2; c++)
            {
                float side = (r[0] - r[1] + r[6] - r[7]) * (c ? -1 : 1) * p[ap_reverbWidth];
                float y = sum * .3f + side * .4f + send * p[ap_reverbEarly] * .2f;
                ac_rhi[c] += (y - ac_rhi[c]) * high;
                ac_rlo[c] += (ac_rhi[c] - ac_rlo[c]) * low;
                raw[c] += rv * (ac_rhi[c] - ac_rlo[c]) / (1 + af_abs(raw[c]) * p[ap_reverbDuck] * 5);
            }
        }
        mid = (raw[0] + raw[1]) * .5f;
        float side = (raw[0] - raw[1]) * .5f;
        ac_side += (side - ac_side) * p[ap_lowMono] * .00014f;
        side -= ac_side;
        for (int c = 0; c < 2; c++)
        {
            float z = (mid + (c ? -side : side)) * (1 + mod[3]);
            float high = z - ac_dc[c] + .9985f * ac_dn[c];
            ac_dc[c] = z;
            ac_dn[c] = high;
            out[2 * i + c] = (int32_t)(ac_sat(high * level) * 32767);
        }
    }
}

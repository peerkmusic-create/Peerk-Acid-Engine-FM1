#include "acid_pages.h"

static const char *const ac_names[] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
static const int ac_groups[] = {0, 2, 13, 16, 18, 28, 32, 43, 44, 50, 58};
static const char *const ac_gates[] = {"REST", "NOTE", "TIE"};
static int ac_browse_confirm;
static void ac_go(int pg)
{
    ac_page = ai_limit(pg, 0, 57);
    ac_row = 0;
    ac_browse_confirm=0;
    ac_notice = "";
    ac_serial++;
}
static void ac_group(int g)
{
    int a = ac_groups[g], b = ac_groups[g + 1];
    ac_go(ac_page >= a && ac_page < b ? a + (ac_page - a + 1) % (b - a) : a);
    ac_browse_confirm=(g==8 && (ac_page==46||ac_page==47));
}
static void ac_transport(int on)
{
    ac_live = !!on;
    if (!ac_live)
    {
        ac_on = 0;
        ac_pos = -1;
    }
    ac_rev++;
}
static void ac_save_slot(int k, int load);
static int ac_store_hist(void);
static void ac_param(int id, int value)
{
    value = ai_limit(value, 0, 16383);
    ac.p[id] = value;
    if (id == ap_scaleMask)
        for (unsigned i = 0; i < 30; ++i)
            if (ac_scales[i] == ac_mask()) {
                ac_scale = i;
                break;
            }
    if (id == ap_pattern)
        ac_switch(ac_int(id));
    if (id == ap_length)
        ac_cursor = ai_limit(ac_cursor, 0, ac_int(id) - 1);
    ac_rev++;
}
static void ac_param_turn(int id, int d)
{
    const AcidSpec *s = &acid_specs[id];
    if (id == ap_bpm)
    {
        ac_put(id, ac_round(ac_val(id)) + d);
        ac_rev++;
    }
    else if (s->integer)
    {
        int v = ai_limit(ac_int(id) + d, (int)s->lo, (int)s->hi);
        ac_put(id, (float)v);
        ac_param(id, ac.p[id]);
    }
    else
    {
        float value = ac_val(id);
        float inc = (s->hi - s->lo) / 128;
        if (id == ap_cutoff || id == ap_delayHigh || id == ap_delayLow || id == ap_loCross ||
            id == ap_hiCross || id == ap_reverbHigh || id == ap_reverbLow)
            inc = value * .045f;
        ac_put(id, value + inc * d);
        ac_rev++;
    }
}
static void ac_midi(int st, int ch, int a, int b)
{
    if (ac_channel && ch + 1 != ac_channel)
        return;
    ac_lastmsg[0] = ch + 1;
    ac_lastmsg[1] = st;
    ac_lastmsg[2] = a;
    ac_lastmsg[3] = b;
    if (st == 0x90 || st == 0x80)
        ac_key(a, st == 0x90 ? b : 0);
    if (st == 0xb0)
    {
        if (a == 123 || a == 120)
        {
            for (int i = 0; i < 128; i++)
                ac_keys[i] = 0;
            ac_on = ac_rheld = 0;
            ac_live_note = -1;
        }
        else if (ac_learn >= 0)
        {
            ac_cc[a] = ac_learn;
            ac_learn = -1;
            ac_notice = "CC ASIGNADO";
            ac_rev++;
        }
        else if (ac_cc[a] >= 0)
            ac_param(ac_cc[a], b * 129);
    }
    if (st == 0xe0)
        ac_bend = ((a + 128 * b) - 8192) / 4096.f;
    if (st == 0xc0 && a < 16)
        ac_switch(a);
    ac_serial++;
}
static void ac_clock_msg(int st)
{
    if (!ac_clock)
        return;
    if (st == 0xfa)
    {
        ac_ser = ac_remaining = ac_clkticks = 0;
        ac_external_step = 1;
        ac_transport(1);
    }
    if (st == 0xfc)
        ac_transport(0);
    if (st == 0xfb)
        ac_transport(1);
    if (st == 0xf8)
    {
        static const int ticks[] = {24, 12, 6, 3, 8, 4};
        if (++ac_clkticks >= ticks[ac_int(ap_rate)])
        {
            ac_clkticks = 0;
            ac_external_step = 1;
        }
    }
}
static void ac_octave(int d)
{
    if (ac_page == 32 || ac_page == 34 || ac_page == 41)
    {
        int i = ac_cursor;
        while (i > 0 && ac.steps[i].gate == 2)
            i--;
        int note = ac.steps[i].note % 12 + 12 * ai_limit(ac.steps[i].note / 12 + d, 0, 8);
        ac.steps[i].note = note;
        for (i++; i < ac_int(ap_length) && ac.steps[i].gate == 2; i++)
            ac.steps[i].note = note;
        ac_rev++;
    }
    else {
        ac_oct = ai_limit(ac_oct + d, -4, 4);
        ac_rev++;
    }
}
static int ac_generate_saved(int mutate)
{
    if (ac_lock_pattern)
    {
        ac_notice = "PATRON BLOQUEADO";
        return 4;
    }
    if (ac_live)
    {
        ac_notice = "DETEN PLAY";
        return 1;
    }
    if (!ac_generate(mutate))
        return 2;
    if (!ac_store_hist())
    {
        ac_copy(ac.steps, ac_undo);
        ac_nseen--;
        ac_notice = "ERROR AL GUARDAR";
        return 3;
    }
    ac_put(ap_morphEnabled, 0);
    return 0;
}
static void ac_random_scale(void)
{
    /* Exclude the sounding scale, including after an editor change. */
    unsigned choices[30], count = 0;
    for (unsigned i = 0; i < 30; ++i)
        if (ac_scales[i] != ac_mask())
            choices[count++] = i;
    ac_scale = choices[ac_rng() % count];
    ac_put(ap_scaleMask, ac_scales[ac_scale]);
    ac_notice = "";
    ac_rev++;
}
static void ac_set_row(int pg, int row, int d)
{
    if (!d)
        return;
    const AcidPage *p = &ac_pages[pg];
    if (row >= p->count)
        return;
    int id = ac_fields[p->first + row].param;
    if (pg == 28 && row == 1)
    {
        ac_scale = ai_limit(ac_scale + d, 0, 29);
        ac_put(ap_scaleMask, ac_scales[ac_scale]);
        ac_rev++;
        return;
    }
    if (id >= 0)
    {
        ac_param_turn(id, d);
        return;
    }
    int forward = d > 0;
    AcidStep *s = &ac.steps[ac_cursor];
    static const uint8_t targets[] = {19, 24, 26};
    ac_serial++;
    switch (pg)
    {
    case 1:
        if (forward && row < 10)
            ac_go(ac_groups[row]);
        break;
    case 11:
        if (row == 2 || row == 3)
        {
            int j = row - 2;
            ac_copy(ac_scene[j], ac.steps);
            for (int i = 0; i < AP_COUNT; i++)
                ac_scene_p[j][i] = ac.p[i];
            ac_valid[j] = 1;
            ac_notice = j ? "B CAPTURADA" : "A CAPTURADA";
        }
        else if (row == 4 || row == 5)
        {
            int j = row - 4;
            if (ac_valid[j])
            {
                ac_mark();
                ac_copy(ac.steps, ac_scene[j]);
                for (int i = 0; i < AP_COUNT; i++)
                    if (i != ap_pattern)
                        ac.p[i] = ac_scene_p[j][i];
                ac_notice = "ESCENA CARGADA";
            }
        }
        else if (row == 6 && ac_valid[0] && ac_valid[1])
        {
            ac_mark();
            for (int i = 0; i < 64; i++)
                ac.steps[i] = ac_morphed(i);
            ac_put(ap_morphEnabled, 0);
            ac_notice = "MORPH A PATRON";
        }
        break;
    case 18:
        if (forward && row < 3)
            ac_go(targets[row]);
        break;
    case 19:
        if (row == 5)
            for (int j = 0; j < 3; j++)
            {
                ac_put(ap_bandTypeLow + j, ac_rng() % 6);
                ac.p[ap_lowDrive + j] = ac_rng() & 16383;
            }
        break;
    case 28:
        ac_go(29);
        break;
    case 29:
        ac_go(row ? 31 : 30);
        break;
    case 30:
        if (!row)
            ac_scale = ai_limit(ac_scale + d, 0, 29);
        else
        {
            ac_put(ap_scaleMask, ac_scales[ac_scale]);
            ac_go(28);
        }
        break;
    case 31:
        if (row == 0)
            ac_param_turn(ap_genRoot, d);
        if (row == 1)
            ac_interval = ai_limit(ac_interval + d, 0, 11);
        if (row == 2)
        {
            int m = ac_mask();
            ac_put(ap_scaleMask, (forward ? m | (1 << ac_interval) : m & ~(1 << ac_interval)) | 1);
        }
        if (row == 3)
            ac_put(ap_scaleMask, ai_limit(ac_mask() + d * 2, 1, 4095) | 1);
        break;
    case 32:
    case 41:
        if (!row)
            ac_cursor = ai_limit(ac_cursor + d, 0, ac_int(ap_length) - 1);
        if (pg == 41 && row == 1)
            ac_arm = forward;
        if ((pg == 32 && row == 1) || (pg == 41 && row == 3))
        {
            int old = s->note;
            int dir = d > 0 ? 1 : -1;
            for (int k = 0; k < ai_limit(d * dir, 1, 64); k++)
            {
                int v = old + dir;
                while (v >= 0 && v < 108 && ac_int(ap_scaleEnabled) && !ac_allowed(v))
                    v += dir;
                old = ai_limit(v, 0, 107);
            }
            s->note = old;
            if (!s->gate)
                s->gate = 1;
        }
        if (row == 2)
            s->gate = ai_limit(s->gate + d, 0, 2);
        if (pg == 32 && row == 3)
            ac_cursor = ai_limit(ac_cursor + 16 * d, 0, ac_int(ap_length) - 1);
        break;
    case 34:
        if (!row)
            s->gate = ai_limit(s->gate + d, 0, 2);
        if (row == 1)
            s->accent = forward;
        if (row == 2)
            s->slide = forward;
        if (row == 3)
            s->repeat = ai_limit(s->repeat + d, 1, 8);
        if (row == 4)
            s->prob = ai_limit(s->prob + d, 0, 100);
        break;
    case 35:
        if (row < 3)
        {
            const int ids[] = {ap_cutoff, ap_decay, ap_drive};
            s->lock[row] = ai_limit((s->lock[row] ? s->lock[row] : ac.p[ids[row]] + 1) + d * 96, 0, 16384);
        }
        else if (row == 3)
            ac.protect[ac_cursor] = forward;
        else
            for (int i = 0; i < 3; i++)
                s->lock[i] = 0;
        break;
    case 37:
        if (row == 4 || row == 5)
            ac_generate_saved(row == 5);
        break;
    case 38:
        if (row == 1)
        {
            ac_copy(ac_clip, ac.steps);
            ac_hasclip = 1;
            ac_notice = "COPIADO";
        }
        if (row == 2 && ac_hasclip)
        {
            ac_mark();
            ac_copy(ac.steps, ac_clip);
        }
        if (row == 3 && ac_hasu)
        {
            ac_copy(ac_redo, ac.steps);
            ac_copy(ac.steps, ac_undo);
            ac_hasr = 1;
            ac_hasu = 0;
        }
        if (row == 4 && ac_hasr)
        {
            ac_copy(ac_undo, ac.steps);
            ac_copy(ac.steps, ac_redo);
            ac_hasr = 0;
            ac_hasu = 1;
        }
        if (row == 5)
            ac_go(39);
        break;
    case 39:
        if (row < 2)
            ac_phrase = ai_limit(ac_phrase + d, 0, AC_SONG_COUNT - 1);
        else
            ac_go(40);
        break;
    case 40:
        if (row == 0)
            ac_switch(ai_limit(ac_bank + d, 0, 15));
        if (row == 1)
            ac_adapt = forward;
        if (row == 2 && forward)
        {
            ac_editing++;
            ac_mark();
            ac_apply_phrase(ac_phrase, ac_adapt);
            ac_program = ac_phrase;
            ac_editing--;
            ac_go(32);
        }
        break;
    case 42:
        if (!row)
            ac_switch(ai_limit(ac_bank + d, 0, 15));
        if (row == 1)
            ac_go(32);
        if (row == 2 && forward)
        {
            ac_mark();
            for (int i = 0; i < 64; i++)
                ac.steps[i] = ac_blank();
            ac_go(32);
        }
        break;
    case 43:
        if (!row)
            ac_arp = ai_limit(ac_arp + d, 0, 4);
        if (row == 2)
            ac_arpoct = ai_limit(ac_arpoct + d, 1, 4);
        if (row == 4)
            ac_hold = forward;
        break;
    case 44:
        if (!row)
            ac_slot = ai_limit(ac_slot + d, 0, 3);
        if (row == 1)
            ac_save_slot(ac_slot, 1);
        if (row == 2)
            ac_go(45);
        if (row == 3)
            ac_go(47);
        if (row == 4)
            ac_factory(ac_program + d);
        if (row == 5)
            ac_lock_sound = forward;
        if (row == 6)
            ac_lock_pattern = forward;
        break;
    case 45:
        if (row == 0)
            ac_slot = ai_limit(ac_slot + d, 0, 3);
        else
            ac_go(46);
        break;
    case 46:
        ac_go(44);
        if (row && forward)
            ac_save_slot(ac_slot, 0);
        break;
    case 47:
        ac_go(44);
        if (row && forward)
        {
            ac_mark();
            ac_initial();
        }
        break;
    case 48:
        ac_go(49);
        break;
    case 49:
        ac_notice = "MIDI / WAV / PAE EN PC";
        break;
    case 50:
        if (row == 0)
            ac_go(51);
        if (row == 2)
            ac_go(55);
        if (row == 3)
            ac_go(56);
        if (row == 4)
            ac_go(57);
        break;
    case 51:
        if (!row)
            ac_channel = ai_limit(ac_channel + d, 0, 16);
        if (row == 1)
            ac_go(52);
        if (row == 2)
            ac_go(54);
        if (row == 3)
            ac_clock = forward;
        break;
    case 52:
        if(!row) ac_target=ai_limit(ac_target+d,0,AP_COUNT-1);
        else if(row==1){
            int old=-1;
            for(int j=0;j<128;j++)if(ac_cc[j]==ac_target)old=j;
            int dest=ai_limit(old+d,-1,127);
            for(int j=0;j<128;j++)if(ac_cc[j]==ac_target)ac_cc[j]=-1;
            if(dest>=0)ac_cc[dest]=ac_target;
        }else{ac_go(53);ac_learn=ac_target;}
        break;
    case 53:
        if (row < 2)
            ac_learn = ac_target;
        else
        {
            for (int i = 0; i < 128; i++)
                if (ac_cc[i] == ac_target)
                    ac_cc[i] = -1;
            ac_learn = -1;
        }
        break;
    case 55:
        if (row && forward)
            ac_reset();
        ac_go(50);
        break;
    case 54:
    case 56:
    case 57:
        ac_go(50);
        break;
    }
    ac_rev++;
}

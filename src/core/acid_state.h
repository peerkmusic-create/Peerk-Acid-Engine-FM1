/* Peerk Acid FM-1. Shared LCD/audio/USB model; no desktop runtime on the target. */
#include "acid_params.h"
#include "acid_scales.h"
#include <stdint.h>
typedef struct
{
    uint8_t note, gate, accent, slide, repeat, prob;
    uint16_t lock[3];
} AcidStep;
typedef struct
{
    uint16_t p[AP_COUNT];
    AcidStep steps[64];
    uint8_t protect[64];
} AcidPatch;
static AcidPatch ac __attribute__((section(".acid_patterns")));
static AcidStep ac_banks[15][64] __attribute__((section(".acid_patterns")));
static AcidStep ac_clip[64];
static AcidStep ac_undo[64] __attribute__((section(".pool"))),
    ac_redo[64] __attribute__((section(".pool"))), ac_scene[2][64] __attribute__((section(".pool")));
static uint16_t ac_scene_p[2][AP_COUNT] __attribute__((section(".acid_patterns")));
static volatile uint8_t ac_editing, ac_panel_ready;
static volatile uint32_t ac_display_cycles, ac_audio_cycles;
static uint8_t ac_page, ac_row, ac_bank, ac_cursor, ac_slot,
    ac_scale = 5, ac_interval, ac_phrase, ac_adapt, ac_arm, ac_live, ac_valid[2], ac_hasclip,
    ac_hasu, ac_hasr;
static uint8_t ac_home_presses;
static int ac_oct, ac_arp, ac_arpoct = 1, ac_hold, ac_channel, ac_learn = -1, ac_target, ac_clock,
                           ac_lastmsg[4], ac_pos = -1;
static int8_t ac_cc[128];
static volatile uint32_t ac_rev, ac_last_pulse;
static int ac_external_step;
static const char *ac_notice = "";
static uint32_t ac_seed = 0xbaded123u, ac_serial;
static uint32_t ac_hash(uint32_t x)
{
    x ^= x >> 16;
    x *= 0x7feb352du;
    x ^= x >> 15;
    x *= 0x846ca68bu;
    return x ^ (x >> 16);
}
static uint32_t ac_rng(void)
{
    ac_seed ^= ac_seed << 13;
    ac_seed ^= ac_seed >> 17;
    ac_seed ^= ac_seed << 5;
    return ac_seed;
}
static int ai_limit(int n, int a, int b) { return n < a ? a : n > b ? b : n; }
static float af_limit(float n, float a, float b) { return n < a ? a : n > b ? b : n; }
static float af_abs(float n) { return n < 0 ? -n : n; }
static int ac_round(float n) { return (int)(n < 0 ? n - .5f : n + .5f); }
static float ac_val(int id)
{
    const AcidSpec *s = &acid_specs[id];
    float v = s->lo + ac.p[id] * (s->hi - s->lo) / 16383.f;
    return s->integer ? (float)ac_round(v) : v;
}
static int ac_int(int id) { return (int)ac_val(id); }
static void ac_put(int id, float v)
{
    const AcidSpec *s = &acid_specs[id];
    ac.p[id] = (uint16_t)ac_round(af_limit((v - s->lo) / (s->hi - s->lo), 0, 1) * 16383.f);
}
static void ac_copy(AcidStep *to, const AcidStep *from)
{
    unsigned i;
    for (i = 0; i < 64; i++)
        to[i] = from[i];
}
static void ac_mark(void)
{
    ac_copy(ac_undo, ac.steps);
    ac_hasu = 1;
    ac_hasr = 0;
}
static AcidStep *ac_bankptr(int b) { return b == ac_bank ? ac.steps : ac_banks[b > ac_bank ? b - 1 : b]; }
static AcidStep *ac_lane_ptr(int b) { return b < 16 ? ac_bankptr(b) : ac_scene[b - 16]; }
static void ac_switch(int n)
{
    if (n == ac_bank)
        return;
    ac_editing++;
    int ix = n > ac_bank ? n - 1 : n;
    for (unsigned i = 0; i < 64; i++)
    {
        AcidStep t = ac.steps[i];
        ac.steps[i] = ac_banks[ix][i];
        ac_banks[ix][i] = t;
    }
    /* Rotate the spare slots back into ascending bank order. */
    if (n > ac_bank)
    {
        for (int j = ix; j > ac_bank; j--)
            for (unsigned k = 0; k < 64; k++)
            {
                AcidStep t = ac_banks[j][k];
                ac_banks[j][k] = ac_banks[j - 1][k];
                ac_banks[j - 1][k] = t;
            }
    }
    else
    {
        for (int j = ix; j < ac_bank - 1; j++)
            for (unsigned k = 0; k < 64; k++)
            {
                AcidStep t = ac_banks[j][k];
                ac_banks[j][k] = ac_banks[j + 1][k];
                ac_banks[j + 1][k] = t;
            }
    }
    ac_bank = n;
    ac_hasu = ac_hasr = 0;
    ac_put(ap_pattern, n);
    ac_rev++;
    ac_editing--;
}
static AcidStep ac_blank(void)
{
    AcidStep s = {48, 0, 0, 0, 1, 100, {0, 0, 0}};
    return s;
}
static void ac_initial(void)
{
    static const uint8_t gate[] = {1, 2, 2, 1, 0, 1, 1, 0, 1, 0, 1, 2, 1, 1, 0, 1},
                         notes[] = {43, 43, 31, 43, 46, 34, 34, 46, 34};
    int n = 0, last = 43;
    for (int i = 0; i < 64; i++)
    {
        AcidStep s = ac_blank();
        if (i < 16)
        {
            s.gate = gate[i];
            if (s.gate == 1)
                last = notes[n++];
            s.note = last;
            s.accent = i == 0;
        }
        ac.steps[i] = s;
    }
    ac_put(ap_length, 16);
}
static void ac_reset(void)
{
    for (int i = 0; i < 64; i++)
        ac.protect[i] = 0;
    for (int i = 0; i < AP_COUNT; i++)
    {
        ac.p[i] = acid_specs[i].init;
        ac_scene_p[0][i] = ac_scene_p[1][i] = ac.p[i];
    }
    for (int i = 0; i < 128; i++)
        ac_cc[i] = -1;
    ac_cc[74] = ap_cutoff;
    ac_cc[71] = ap_resonance;
    ac_bank = 0;
    for (int b = 0; b < 15; b++)
        for (int s = 0; s < 64; s++)
            ac_banks[b][s] = ac_blank();
    ac_initial();
    ac_cursor = 0;
    ac_live = ac_arm = ac_valid[0] = ac_valid[1] = ac_hasu = ac_hasr = ac_hasclip = 0;
    ac_pos = -1;
    ac_rev++;
}
static int ac_mask(void)
{
    static const int legacy[] = {1453, 2741, 1451, 1193};
    int m = ac_int(ap_scaleMask);
    return m ? (m | 1) : legacy[ac_int(ap_genScale)];
}
static int ac_allowed(int note) { return (ac_mask() >> ((note - ac_int(ap_genRoot) + 144) % 12)) & 1; }
static int ac_snap(int n)
{
    n = ai_limit(n, 0, 107);
    for (int d = 0; d < 12; d++)
    {
        if (n >= d && ac_allowed(n - d))
            return n - d;
        if (n + d < 108 && ac_allowed(n + d))
            return n + d;
    }
    return n;
}
static void ac_note_set(int n)
{
    ac.steps[ac_cursor].note = ac_int(ap_scaleEnabled) ? ac_snap(n) : ai_limit(n, 0, 107);
}
static uint32_t ac_fingerprint(const AcidStep *s, int n)
{
    uint32_t h = 2166136261u;
    for (int i = 0; i < n; i++)
    {
        uint32_t v = s[i].gate;
        if (v == 1)
            v |= s[i].note << 2 | s[i].accent << 10 | s[i].slide << 11;
        h = (h ^ v) * 16777619u;
    }
    return h ^ (uint32_t)n;
}
/* Record unique audible phrases including rests and articulation. Fail closed when full. */
#define AC_HISTORY 511
static uint32_t ac_seen[AC_HISTORY] __attribute__((section(".pool")));
static unsigned ac_nseen;
static int ac_generate(int mutate)
{
    int n = ac_int(ap_length), notes[26], nn = 0, base = 36 + ac_int(ap_genRoot);
    AcidStep candidate[64];
    for (int j = base; j <= base + ac_int(ap_genRange); j++)
        if (ac_allowed(j))
            notes[nn++] = j;
    if (!nn || ac_nseen == AC_HISTORY)
    {
        ac_notice = "HISTORIAL LLENO";
        return 0;
    }
    for (int tries = 0; tries < 128; tries++)
    {
        ac_copy(candidate, ac.steps);
        for (int i = 0; i < n; i++)
        {
            AcidStep *s = &candidate[i];
            if (!mutate || ac_rng() % 3 == 0)
            {
                *s = ac_blank();
                s->note = notes[ac_rng() % nn];
                s->gate = (ac_rng() & 16383u) < ac.p[ap_genDensity];
                s->accent = (ac_rng() & 16383u) < ac.p[ap_genAccent];
                s->slide = (ac_rng() & 16383u) < ac.p[ap_genSlide];
            }
            else if (s->gate == 1)
                s->note = ac_snap(s->note);
        }
        uint32_t h = ac_fingerprint(candidate, n);
        if (h == ac_fingerprint(ac.steps, n))
            continue;
        unsigned j = 0;
        while (j < ac_nseen && ac_seen[j] != h)
            j++;
        if (j == ac_nseen)
        {
            ac_mark();
            ac_copy(ac.steps, candidate);
            ac_seen[ac_nseen++] = h;
            ac_notice = "FRASE NUEVA";
            ac_rev++;
            return 1;
        }
    }
    ac_notice = "SIN VARIANTE NUEVA";
    return 0;
}
static int ac_lerp(int a, int b, int t) { return a + (b - a) * t / 16383; }
static AcidStep ac_morphed(int i)
{
    AcidStep s = ac.steps[i];
    if (!(ac_int(ap_morphEnabled) && ac_valid[0] && ac_valid[1]))
        return s;
    AcidStep a = ac_scene[0][i], b = ac_scene[1][i];
    int t = ac.p[ap_morphAmount], choice = t > (int)(ac_hash(i + 19403u) % 16383);
    s = a;
    if (ac_int(ap_morphNotes) && !ac.protect[i])
    {
        s.note = ac_lerp(a.note, b.note, t);
        if (ac_int(ap_scaleEnabled) && t && t != 16383)
            s.note = ac_snap(s.note);
        s.gate = choice ? b.gate : a.gate;
        s.repeat = choice ? b.repeat : a.repeat;
        s.prob = ac_lerp(a.prob, b.prob, t);
    }
    if (ac_int(ap_morphAccent))
        s.accent = choice ? b.accent : a.accent;
    if (ac_int(ap_morphSlide))
        s.slide = choice ? b.slide : a.slide;
    if (ac_int(ap_morphTimbre))
        for (int j = 0; j < 3; j++)
            s.lock[j] = choice ? b.lock[j] : a.lock[j];
    return s;
}
#include "acid_songs.h"
static const char *ac_title(int index)
{
    return index < 0 ? "Sesion guardada" : acid_songs[index].title;
}
static void ac_apply_phrase(int index, int adapt)
{
    const AcidSong *song = &acid_songs[index];
    for (int i = 0; i < 64; ++i) {
        AcidStep step = ac_blank();
        if (i < song->length) {
            const uint8_t *v = song->steps[i];
            step.note = adapt ? ac_snap(v[0]) : v[0];
            step.gate = v[1] & 3;
            step.accent = (v[1] >> 2) & 1;
            step.slide = (v[1] >> 3) & 1;
        }
        ac.steps[i] = step;
    }
    ac_put(ap_length, song->length);
    ac_put(ap_rate, song->rate);
    ac_put(ap_root, 0);
    ac_put(ap_direction, 0);
    ac_put(ap_swing, 0);
    ac_put(ap_scaleEnabled, adapt || index == 0);
    ac_put(ap_accentLength, 0);
    ac_put(ap_slideLength, 0);
    ac_put(ap_timbreLength, 0);
    ac_put(ap_morphEnabled, 0);
    ac_cursor = 0;
}
static int ac_seq_param(int id)
{
    return id == ap_pattern || id == ap_bpm || id == ap_mode ||
           (id >= ap_length && id <= ap_rate) || id == ap_gate || id == ap_swing ||
           id == ap_scaleEnabled || id == ap_scaleMask || id == ap_genRoot || id == ap_genScale ||
           id >= ap_accentLength;
}
static int ac_program, ac_lock_sound, ac_lock_pattern;
static void ac_factory(int n)
{
    ac_editing++;
    n = ai_limit(n, 0, AC_SONG_COUNT - 1);
    ac_program = n;
    const AcidSong *song = &acid_songs[n];
    if (!ac_lock_sound) {
        for (int i = 0; i < AP_COUNT; ++i)
            if (!ac_seq_param(i))
                ac.p[i] = acid_specs[i].init;
        ac_put(ap_wave, song->wave);
        if (n != 0) {
            ac_put(ap_cutoff, song->cutoff);
            ac_put(ap_resonance, song->resonance / 100.f);
            ac_put(ap_env, song->env / 10.f);
            ac_put(ap_decay, song->decay / 100.f);
        }
    }
    if (!ac_lock_pattern) {
        ac_apply_phrase(n, 0);
        ac_valid[0] = ac_valid[1] = 0;
        for (int i = 0; i < 64; ++i)
            ac.protect[i] = 0;
    }
    ac_rev++;
    ac_editing--;
}

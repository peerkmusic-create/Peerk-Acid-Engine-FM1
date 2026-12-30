/* SPDX-License-Identifier: GPL-3.0-only
   Browser host for the unmodified Acid Solo firmware engine and USB protocol. */
#include <stdint.h>
#include "acid_state.h"
#include "acid_dsp.h"
#include "acid_controls.h"
static int ac_store_hist(void) { return 1; }
static AcidPatch slots[4];
static uint8_t has_slot[4];
static void ac_save_slot(int k, int load) {
    if (load && has_slot[k]) ac = slots[k];
    if (!load) { slots[k] = ac; has_slot[k] = 1; }
}
#define FELUCCA_ID "FM-1_731000300"
static uint8_t request[160], response[160];
static int response_length;
static void ota_wire_send(uint8_t *data, unsigned count) {
    if (count > sizeof response) return;
    for (unsigned i = 0; i < count; ++i) response[i] = data[i];
    response_length = (int)count;
}
#include "acid_wire.h"
extern void host_init(void);
extern void host_play(int);
void initialize(void) { ac_reset(); ac_factory(0); host_init(); }
uint8_t *input_data(void) { return request; }
uint8_t *output_data(void) { return response; }
int exchange(unsigned count) {
    response_length = 0;
    if (count <= sizeof request) ac_wire(request, count);
    if(response_length && request[4]==5) host_play(ac_live);
    return response_length;
}
static AcidStep snapshot[64];
int sync_engine(float **params, AcidStep **steps) {
    if(ac_cached==ac_rev) return 0;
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

    for(int k=0;k<64;++k) snapshot[k]=ac_morphed(k);
    *params=ac_par;*steps=snapshot;
    return 1;
}
void set_position(int step){ac_pos=step;}

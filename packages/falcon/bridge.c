#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include "api.h"
#include "randombytes.h"

#define MAX_MESSAGE 256
#define WIRE_SIGNATURE 666
#define PUBLIC_BYTES PQCLEAN_FALCON512_CLEAN_CRYPTO_PUBLICKEYBYTES
#define SECRET_BYTES PQCLEAN_FALCON512_CLEAN_CRYPTO_SECRETKEYBYTES

_Static_assert(PUBLIC_BYTES == 897 && SECRET_BYTES == 1281, "unexpected Falcon encoding");
__attribute__((import_module("env"), import_name("fill_random")))
extern void fill_random(uint8_t *, size_t);

int randombytes(uint8_t *output, size_t length) {
    fill_random(output, length);
    return 0;
}

static uint8_t public_key[PUBLIC_BYTES], secret_key[SECRET_BYTES], message[MAX_MESSAGE];
static uint8_t signature[PQCLEAN_FALCON512_CLEAN_CRYPTO_BYTES];

uint8_t *falqon_public(void) { return public_key; }
uint8_t *falqon_secret(void) { return secret_key; }
uint8_t *falqon_message(void) { return message; }
uint8_t *falqon_signature(void) { return signature; }

int falqon_keygen(void) {
    return PQCLEAN_FALCON512_CLEAN_crypto_sign_keypair(public_key, secret_key);
}

int falqon_sign(size_t length) {
    if (length > MAX_MESSAGE) return -1;
    for (unsigned attempt = 0; attempt < 8; ++attempt) {
        size_t size = 0;
        if (PQCLEAN_FALCON512_CLEAN_crypto_sign_signature(signature, &size, message, length, secret_key)) return -1;
        if (size <= WIRE_SIGNATURE && size >= 41 && signature[0] == 0x39) return (int)size;
    }
    return -1;
}

int falqon_verify(size_t length, size_t size) {
    if (length > MAX_MESSAGE || size < 41 || size > WIRE_SIGNATURE || signature[0] != 0x39) return -1;
    return PQCLEAN_FALCON512_CLEAN_crypto_sign_verify(signature, size, message, length, public_key);
}

void falqon_clear(void) {
    volatile uint8_t *bytes = secret_key;
    for (size_t i = 0; i < SECRET_BYTES; ++i) bytes[i] = 0;
    memset(message, 0, sizeof(message));
    memset(signature, 0, sizeof(signature));
    memset(public_key, 0, sizeof(public_key));
}

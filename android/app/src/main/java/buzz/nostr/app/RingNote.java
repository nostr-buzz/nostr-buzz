package buzz.nostr.app;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Opens the `ring` tag of a call (NIP.md, src/lib/calls/ringTag.ts): XChaCha20-Poly1305 with the
 * key two people share for calls only. Android has the cipher with the short nonce from version 9
 * on; the first step, which takes 16 bytes of the long nonce, is made here.
 */
final class RingNote {
    private RingNote() {}

    /** The note's text, or null when `key` didn't seal it for this person and time. */
    static String open(String sealed, String key, String bound) {
        try {
            byte[] data = hex(sealed);
            byte[] nonce = new byte[12];
            System.arraycopy(data, 16, nonce, 4, 8);
            Cipher cipher = Cipher.getInstance("ChaCha20-Poly1305");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(subkey(hex(key), Arrays.copyOf(data, 16)), "ChaCha20"), new IvParameterSpec(nonce));
            cipher.updateAAD(bound.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(data, 24, data.length - 24), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | RuntimeException wrongKey) {
            return null;
        }
    }

    private static byte[] hex(String text) {
        byte[] bytes = new byte[text.length() / 2];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return bytes;
    }

    /** HChaCha20. */
    static byte[] subkey(byte[] key, byte[] nonce) {
        int[] s = new int[16];
        s[0] = 0x61707865; s[1] = 0x3320646e; s[2] = 0x79622d32; s[3] = 0x6b206574;
        ByteBuffer.wrap(key).order(ByteOrder.LITTLE_ENDIAN).asIntBuffer().get(s, 4, 8);
        ByteBuffer.wrap(nonce).order(ByteOrder.LITTLE_ENDIAN).asIntBuffer().get(s, 12, 4);
        for (int round = 0; round < 10; round++) {
            for (int i = 0; i < 4; i++) mix(s, i, 4 + i, 8 + i, 12 + i);
            for (int i = 0; i < 4; i++) mix(s, i, 4 + (i + 1) % 4, 8 + (i + 2) % 4, 12 + (i + 3) % 4);
        }
        ByteBuffer out = ByteBuffer.allocate(32).order(ByteOrder.LITTLE_ENDIAN);
        for (int i : new int[] {0, 1, 2, 3, 12, 13, 14, 15}) out.putInt(s[i]);
        return out.array();
    }

    private static void mix(int[] s, int a, int b, int c, int d) {
        s[a] += s[b]; s[d] = Integer.rotateLeft(s[d] ^ s[a], 16);
        s[c] += s[d]; s[b] = Integer.rotateLeft(s[b] ^ s[c], 12);
        s[a] += s[b]; s[d] = Integer.rotateLeft(s[d] ^ s[a], 8);
        s[c] += s[d]; s[b] = Integer.rotateLeft(s[b] ^ s[c], 7);
    }
}

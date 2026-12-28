package buzz.nostr.app;

/** A public key as people see it (NIP-19): bech32 with the prefix "npub". */
final class Npub {
    private static final String LETTERS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    private static final int[] STEPS = {0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3};

    private Npub() {}

    static String of(String hex) {
        StringBuilder text = new StringBuilder("npub1");
        // The prefix, spread out as the checksum wants it.
        int check = 1;
        for (char letter : "npub".toCharArray()) check = step(check, letter >> 5);
        check = step(check, 0);
        for (char letter : "npub".toCharArray()) check = step(check, letter & 31);
        int held = 0;
        int bits = 0;
        for (int i = 0; i < hex.length(); i += 2) {
            held = (held << 8 | Integer.parseInt(hex.substring(i, i + 2), 16)) & 0xfff;
            for (bits += 8; bits >= 5; ) {
                bits -= 5;
                int value = held >> bits & 31;
                check = step(check, value);
                text.append(LETTERS.charAt(value));
            }
        }
        if (bits > 0) {
            int value = held << 5 - bits & 31;
            check = step(check, value);
            text.append(LETTERS.charAt(value));
        }
        for (int i = 0; i < 6; i++) check = step(check, 0);
        check ^= 1;
        for (int i = 0; i < 6; i++) text.append(LETTERS.charAt(check >> 5 * (5 - i) & 31));
        return text.toString();
    }

    private static int step(int check, int value) {
        int top = check >>> 25;
        check = (check & 0x1ffffff) << 5 ^ value;
        for (int i = 0; i < 5; i++) if ((top >> i & 1) == 1) check ^= STEPS[i];
        return check;
    }
}

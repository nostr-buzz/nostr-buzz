package buzz.nostr.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Iterator;

/** Who may ring this phone, as the page last said: names and call keys, never the account's key. */
final class People {
    /** Someone's news about a call. */
    static final class News {
        String phase;
        String id;
        String peer;
        String me;
        boolean video;
        boolean fromMe;
        /** The group that is being called, or empty. */
        String group = "";
    }

    private final SharedPreferences store;
    private JSONObject list;

    People(Context context) {
        store = context.getSharedPreferences("people", Context.MODE_PRIVATE);
        try {
            list = new JSONObject(store.getString("list", "{}"));
        } catch (JSONException broken) {
            list = new JSONObject();
        }
    }

    void replace(JSONObject next) {
        JSONObject now = next == null ? null : next.optJSONObject("people");
        // While the page is still loading it knows only some of the people. The others can call already.
        JSONObject had = list.optJSONObject("people");
        if (now != null && had != null && !next.optBoolean("whole") && me().equals(next.optString("me"))) {
            String gone = String.valueOf(next.opt("gone"));
            for (Iterator<String> pubkeys = had.keys(); pubkeys.hasNext(); ) {
                String pubkey = pubkeys.next();
                if (now.has(pubkey) || gone.contains(pubkey)) continue;
                try {
                    now.put(pubkey, had.opt(pubkey));
                } catch (JSONException never) {
                    throw new IllegalStateException(never);
                }
            }
        }
        // So do its groups.
        JSONObject hadGroups = list.optJSONObject("groups");
        JSONObject groups = next == null ? null : next.optJSONObject("groups");
        if (groups != null && hadGroups != null && !next.optBoolean("whole") && me().equals(next.optString("me"))) {
            for (Iterator<String> ids = hadGroups.keys(); ids.hasNext(); ) {
                String id = ids.next();
                if (groups.has(id)) continue;
                try {
                    groups.put(id, hadGroups.opt(id));
                } catch (JSONException never) {
                    throw new IllegalStateException(never);
                }
            }
        }
        if (now != null) {
            // Until a profile has loaded, the page only knows its npub.
            for (Iterator<String> pubkeys = now.keys(); pubkeys.hasNext(); ) {
                String pubkey = pubkeys.next();
                JSONObject before = person(pubkey);
                JSONObject person = now.optJSONObject(pubkey);
                if (before == null || person == null || !person.optString("name").startsWith("npub1")) continue;
                try {
                    person.put("name", before.optString("name"));
                } catch (JSONException never) {
                    throw new IllegalStateException(never);
                }
            }
        }
        list = next == null ? new JSONObject() : next;
        // At once: the app may be stopped any moment, and a cleared list must stay cleared.
        store.edit().putString("list", list.toString()).commit();
    }

    String me() { return list.optString("me"); }
    /** The page is locked with a PIN or a fingerprint, so a call has to wait for it. */
    boolean locked() { return list.optBoolean("lock"); }
    /** The push server the page uses. */
    String server() { return store.getString("server", "https://push.nostr.buzz"); }
    void server(String url) {
        if (url.matches("https://[a-z0-9.:-]+") && !url.equals(server())) store.edit().putString("server", url).apply();
    }
    /** This phone's address at Google, as the server last heard it. */
    String address() { return store.getString("address", ""); }
    void address(String address) { store.edit().putString("address", address).apply(); }
    String language() { return store.getString("language", "en"); }
    void speak(String language) {
        if (language.matches("[a-z]{2}") && !language.equals(language())) store.edit().putString("language", language).apply();
    }

    private JSONObject person(String pubkey) {
        JSONObject people = list.optJSONObject("people");
        return people == null ? null : people.optJSONObject(pubkey);
    }

    /** Whether someone the page didn't name may ring. Off until a page that knows the setting says so. */
    boolean strangers() { return !me().isEmpty() && list.optBoolean("strangers"); }

    boolean knows(String pubkey) { return person(pubkey) != null; }

    String name(String pubkey) {
        JSONObject person = person(pubkey);
        if (person == null) {
            // A stranger: the short npub, as in the page.
            String npub = Npub.of(pubkey);
            return npub.substring(0, 10) + "…" + npub.substring(npub.length() - 4);
        }
        String name = person.optString("name");
        return name.isEmpty() ? "nostr.buzz" : name;
    }

    /**
     * What the phone's call list shows for someone. It has no place for a name, only for a number,
     * so the name stands there, with the @ the list wants. The spaces keep it from reading as
     * someone's nostr.buzz address. A name without letters could pass for a phone number: then the npub.
     */
    String listed(String pubkey) {
        String name = name(pubkey);
        return (person(pubkey) != null && name.codePoints().anyMatch(Character::isLetter) ? name.replace("@", "") : Npub.of(pubkey)) + " @ nostr.buzz";
    }

    boolean muted(String pubkey) {
        JSONObject person = person(pubkey);
        return person == null || person.optLong("mutedUntil") > System.currentTimeMillis() / 1000;
    }

    private JSONObject group(String id) {
        JSONObject groups = list.optJSONObject("groups");
        return groups == null ? null : groups.optJSONObject(id);
    }

    /** A group's name as the page last said, or empty. */
    String groupName(String id) {
        JSONObject group = group(id);
        return group == null ? "" : group.optString("name");
    }

    /** Whether a call to this group stays quiet: it is muted, or the user is not in it. No group: an ordinary call. */
    boolean groupMuted(String id) {
        if (id == null || id.isEmpty()) return false;
        JSONObject group = group(id);
        return group == null || group.optLong("mutedUntil") > System.currentTimeMillis() / 1000;
    }

    /** Whether a call makes a sound now: the user's sound setting and quiet hours (src/lib/quietHours.ts). */
    boolean sound() {
        if (!list.optBoolean("sound", true)) return false;
        JSONObject quiet = list.optJSONObject("quiet");
        if (quiet == null) return true;
        Calendar now = Calendar.getInstance();
        int minute = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        int from = quiet.optInt("from");
        int to = quiet.optInt("to");
        return !(from < to ? minute >= from && minute < to : minute >= from || minute < to);
    }

    /** Opens a call's note with the key of whoever sealed it, or null when no one here did. */
    News open(String sealed, String at, String until) {
        JSONObject people = list.optJSONObject("people");
        String me = me();
        if (people == null || me.isEmpty() || sealed == null || !sealed.matches("(?:[0-9a-f]{2}){41,400}")) return null;
        for (Iterator<String> pubkeys = people.keys(); pubkeys.hasNext(); ) {
            String peer = pubkeys.next();
            String text = RingNote.open(sealed, people.optJSONObject(peer).optString("key"), me + ":" + at + ":" + until);
            if (text == null) continue;
            try {
                JSONArray note = new JSONArray(text);
                News news = new News();
                news.phase = note.getString(0);
                news.id = note.getString(1);
                news.video = note.getInt(2) == 1;
                news.peer = peer;
                news.me = me;
                String from = note.getString(3);
                news.fromMe = from.equals(me);
                news.group = note.optString(4);
                boolean valid = news.id.matches("[0-9a-f]{64}") && (news.fromMe || from.equals(peer)) && !(news.phase.equals("offer") && news.fromMe);
                return valid ? news : null;
            } catch (JSONException broken) {
                return null;
            }
        }
        return null;
    }
}

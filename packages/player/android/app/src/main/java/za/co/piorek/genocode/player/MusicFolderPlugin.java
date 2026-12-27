package za.co.piorek.genocode.player;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.regex.Pattern;

/**
 * Picks a folder of music with Android's own folder picker, and lists the songs in it and in the
 * folders inside it. Each song's id is its content address, which the player reads through
 * Capacitor.convertFileSrc, so the songs are never copied.
 */
@CapacitorPlugin(name = "MusicFolder")
public class MusicFolderPlugin extends Plugin {

    /** The most songs taken from one folder, as in the web app. */
    private static final int MOST_SONGS = 2000;
    /** How deep into folders inside folders it looks. */
    private static final int DEEPEST = 8;
    private static final Pattern MUSIC_ENDING = Pattern.compile(
        "\\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm)$",
        Pattern.CASE_INSENSITIVE
    );

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.reject("No folder was picked", "CANCELLED");
            return;
        }
        Uri tree = data.getData();
        // A big folder takes a while to list, so it's done away from the screen's thread.
        new Thread(() -> {
            try {
                JSArray songs = new JSArray();
                String root = DocumentsContract.getTreeDocumentId(tree);
                list(tree, root, "", songs, 0);
                JSObject answer = new JSObject();
                // A folder's id is like "primary:Music/Albums": its name is the last part.
                String place = root.substring(root.lastIndexOf(':') + 1);
                answer.put("name", place.substring(place.lastIndexOf('/') + 1));
                answer.put("songs", songs);
                call.resolve(answer);
            } catch (Exception e) {
                call.reject("The folder can't be read", e);
            }
        }).start();
    }

    /** Adds the songs in the folder `id` to `out`, then those in the folders inside it. */
    private void list(Uri tree, String id, String path, JSArray out, int depth) {
        if (depth > DEEPEST || out.length() >= MOST_SONGS) return;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, id);
        String[] columns = { Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE };
        try (Cursor c = getContext().getContentResolver().query(children, columns, null, null, null)) {
            while (c != null && c.moveToNext() && out.length() < MOST_SONGS) {
                String child = c.getString(0);
                String name = c.getString(1);
                String type = c.getString(2);
                if (name == null) continue;
                if (Document.MIME_TYPE_DIR.equals(type)) {
                    list(tree, child, path + name + "/", out, depth + 1);
                } else if ((type != null && type.startsWith("audio/")) || MUSIC_ENDING.matcher(name).find()) {
                    JSObject song = new JSObject();
                    song.put("name", name);
                    song.put("path", path + name);
                    song.put("type", type);
                    song.put("id", DocumentsContract.buildDocumentUriUsingTree(tree, child).toString());
                    out.put(song);
                }
            }
        }
    }

    /** Where a song can be read: on Android, its content address as it is. */
    @PluginMethod
    public void open(PluginCall call) {
        String id = call.getString("id");
        if (id == null) {
            call.reject("No song was given");
            return;
        }
        JSObject answer = new JSObject();
        answer.put("uri", id);
        call.resolve(answer);
    }
}

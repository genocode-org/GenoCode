package za.co.piorek.genocode.player;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The player's own plugin, for picking a folder of music.
        registerPlugin(MusicFolderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

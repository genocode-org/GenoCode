import UIKit
import Capacitor
import UniformTypeIdentifiers

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = PlayerViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

/** Capacitor's screen, with the player's own plugin. */
class PlayerViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(MusicFolderPlugin())
    }
}

/**
 * Picks a folder of music in the Files app, and lists the songs in it and in the folders inside
 * it. A song is copied into the app's own temporary folder when it's played, because the web
 * page may only read the app's own files.
 */
@objc(MusicFolderPlugin)
public class MusicFolderPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "MusicFolderPlugin"
    public let jsName = "MusicFolder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
    ]

    /** The most songs taken from one folder, as in the web app. */
    private let mostSongs = 2000
    private let musicEndings: Set<String> = ["mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac", "webm"]
    /** The folder picked, kept open for reading while the app runs. */
    private var folder: URL?
    /** The songs found in it; a song's id is its place in this list. */
    private var files: [URL] = []
    private var pending: CAPPluginCall?

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.delegate = self
            self.pending = call
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pending, let url = urls.first else { return }
        pending = nil
        folder?.stopAccessingSecurityScopedResource()
        guard url.startAccessingSecurityScopedResource() else {
            folder = nil
            call.reject("The folder can't be read")
            return
        }
        folder = url
        DispatchQueue.global(qos: .userInitiated).async {
            let base = url.standardizedFileURL.resolvingSymlinksInPath().path
            var found: [URL] = []
            var songs: [[String: Any]] = []
            let walk = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
            while let file = walk?.nextObject() as? URL, found.count < self.mostSongs {
                guard self.musicEndings.contains(file.pathExtension.lowercased()) else { continue }
                let full = file.standardizedFileURL.resolvingSymlinksInPath().path
                let path = full.hasPrefix(base + "/") ? String(full.dropFirst(base.count + 1)) : file.lastPathComponent
                songs.append(["name": file.lastPathComponent, "path": path, "id": String(found.count)])
                found.append(file)
            }
            DispatchQueue.main.async {
                self.files = found
                call.resolve(["name": url.lastPathComponent, "songs": songs])
            }
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pending?.reject("No folder was picked", "CANCELLED")
        pending = nil
    }

    /** Copies a song where the page can read it, and says where that is. */
    @objc func open(_ call: CAPPluginCall) {
        guard let id = Int(call.getString("id") ?? ""), id >= 0, id < files.count else {
            call.reject("No such song")
            return
        }
        let source = files[id]
        let target = FileManager.default.temporaryDirectory.appendingPathComponent("song." + source.pathExtension)
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try? FileManager.default.removeItem(at: target)
                try FileManager.default.copyItem(at: source, to: target)
                call.resolve(["uri": target.absoluteString])
            } catch {
                call.reject("The song can't be read")
            }
        }
    }
}

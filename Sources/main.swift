import AppKit
import UniformTypeIdentifiers

if CommandLine.arguments.dropFirst().first=="--link" {
    do {try Session.cliLink();exit(0)}
    catch {fputs(error.localizedDescription+"\n",stderr);exit(1)}
}
final class App:NSObject,NSApplicationDelegate {
    var reviews=[String:Review]()
    var pending=Set<String>()
    var received=false
    func applicationDidFinishLaunching(_ notification:Notification) {
        NSApp.setActivationPolicy(.regular)
        menus()
        DispatchQueue.main.asyncAfter(deadline:.now()+0.35){[weak self] in
            if let self,!self.received {self.browse()}
        }
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool{
        if !flag && pending.isEmpty {browse()}
        return true
    }
    func application(_ application:NSApplication, open urls:[URL]) {
        received=true
        for url in urls {
            do {
                let session=try (url.isFileURL && url.pathExtension.lowercased() != "idexreview") ? Session(file:url):Session.resolve(url)
                open(session)
            }catch{show(error)}
        }
    }
    func show(_ error:Error){
        NSApp.activate(ignoringOtherApps:true)
        let alert=NSAlert()
        alert.messageText="Unable to open review"
        alert.informativeText=error.localizedDescription
        alert.runModal()
    }
    func open(_ session:Session){
        let key=session.key
        if let r=reviews[key]{r.show();return}
        if pending.contains(key){return}
        pending.insert(key)
        DispatchQueue.global(qos:.userInitiated).async {
            let loaded=Result{try Media(session)}
            DispatchQueue.main.async{
                self.pending.remove(key)
                do{
                    let review=try Review(loaded.get())
                    self.reviews[key]=review
                    review.onClose={ [weak self] in self?.reviews.removeValue(forKey:key) }
                    review.show()
                }catch{self.show(error)}
            }
        }
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply{
        for r in Array(reviews.values) where !r.windowShouldClose(r.window) {return .terminateCancel}
        return .terminateNow
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {pending.isEmpty}
    @objc func browse(){
        let panel=NSOpenPanel()
        panel.allowedContentTypes=(movies+stills).compactMap{UTType(filenameExtension:$0)}
        panel.allowsMultipleSelection=true
        panel.message="Open a local review. Use a link from Codex to send notes directly to a chat."
        if panel.runModal() == .OK {application(NSApp,open:panel.urls)}
    }
    func menus(){
        let menu=NSMenu()
        func section(_ title:String)->NSMenu{
            let item=NSMenuItem()
            let sub=NSMenu(title:title);menu.addItem(item);item.submenu=sub;return sub
        }
        let app=section("Media Review")
        app.addItem(withTitle:"About Media Review",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"Hide Media Review",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"Quit Media Review",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let file=section("File")
        file.addItem(withTitle:"Open…",action:#selector(browse),keyEquivalent:"o").target=self
        file.addItem(withTitle:"Export PDF…",action:#selector(exportReport),keyEquivalent:"e").target=self
        file.addItem(withTitle:"Close",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        let edit=section("Edit")
        for (name,key,action) in [("Undo","z","undo:"),("Redo","Z","redo:"),("Cut","x","cut:"),("Copy","c","copy:"),("Paste","v","paste:"),("Select All","a","selectAll:")] {
            edit.addItem(withTitle:name,action:Selector(action),keyEquivalent:key)
        }
        let window=section("Window")
        window.addItem(withTitle:"Minimize",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        window.addItem(withTitle:"Zoom",action:#selector(NSWindow.performZoom(_:)),keyEquivalent:"")
        window.addItem(withTitle:"Toggle Full Screen",action:#selector(NSWindow.toggleFullScreen(_:)),keyEquivalent:"f").keyEquivalentModifierMask=[.control,.command]
        NSApp.windowsMenu=window
        let help=section("Help")
        help.addItem(withTitle:"Keyboard Shortcuts",action:#selector(keys),keyEquivalent:"/").target=self
        NSApp.mainMenu=menu
    }
    @objc func exportReport(){reviews.values.first{$0.window.isKeyWindow}?.exportPDF()}
    @objc func keys(){
        let a=NSAlert()
        a.messageText="Media Review shortcuts"
        a.informativeText="""
        Space     Play or pause
        ← / →     Step one frame
        Shift + ← / →     Jump to a marked frame
        B / A / E / P     Brush, arrow, ellipse, pin
        N     Comment on the current frame
        C / V     Comments panel / Show or hide marks
        R / F / M     Review tools / Full screen / Mute
        0 / 1     Fit / Actual pixels
        + / −     Zoom in or out
        H, middle drag or Option + drag     Pan
        ⌘Z / ⇧⌘Z     Undo or redo drawing
        ⌘E     Save a PDF
        ⌘Return     Send to chat or copy local notes
        """
        a.runModal()
    }
}
let app=NSApplication.shared
let delegate=App()
app.delegate=delegate
app.run()

import AppKit
import AVFoundation

final class ReviewWindow:NSWindow {
    var keyHandler:((NSEvent)->Bool)?
    override func sendEvent(_ event:NSEvent) {
        if event.type == .keyDown,keyHandler?(event)==true {return}
        super.sendEvent(event)
    }
}
final class Review:NSObject,NSWindowDelegate {
    let media:Media
    let notesFile:URL
    let window:ReviewWindow
    let dock:Dock
    let player:AVPlayer?
    var notes:Notes
    var selected:UUID?
    var history=[[Mark]](),future=[[Mark]]()
    var scheduled:DispatchWorkItem?
    var periodic:Any?
    var atEnd:Any?
    var observation:NSKeyValueObservation?
    var busy=false, exporting=false, closed=false, ready=false
    var seekID=0
    var seeking=false
    var lastSent:Notes?
    var onClose:(()->Void)?
    var canvas:Overlay {dock.stage.canvas}
    var atFrame:[Mark]{notes.marks.filter{$0.frame==notes.frame}}
    init(_ media:Media,notesFile:URL?=nil)throws {
        self.media=media
        self.notesFile=notesFile ?? media.notesURL
        notes=try Notes.restore(self.notesFile,count:media.count)
        player=media.asset.map{AVPlayer(playerItem:AVPlayerItem(asset:$0))}
        dock=Dock(media)
        let visible=NSScreen.main?.visibleFrame.size ?? CGSize(width:1440,height:900)
        let w=min(1140,visible.width*0.90)
        let h=min(max(560,w*media.size.height/media.size.width+(media.isVideo ? 164:136)),visible.height*0.90)
        window=ReviewWindow(contentRect:boxAt(0,0,w,h),styleMask:[.titled,.resizable,.closable,.miniaturizable],backing:.buffered,defer:false)
        super.init()
        selected=notes.marks.last(where:{$0.frame==notes.frame})?.id
        window.delegate=self
        window.contentMinSize=CGSize(width:610,height:450)
        window.isReleasedWhenClosed=false
        window.collectionBehavior=[.fullScreenPrimary]
        window.appearance=NSAppearance(named:.darkAqua)
        window.backgroundColor=C.base
        window.title="Media Review    ·    "+media.session.url.lastPathComponent
        window.titlebarAppearsTransparent=true
        window.isMovableByWindowBackground=false
        window.contentView=dock
        dock.general.stringValue=notes.comment
        dock.updateNoteButton(notes.comment)
        dock.stage.screen.output.player=player
        window.keyHandler={ [weak self] in self?.key($0) ?? false }
        wire()
        rebuild()
        if let player,let item=player.currentItem {
            report("Opening original…")
            observation=item.observe(\.status,options:[.initial,.new]){[weak self] item,_ in
                DispatchQueue.main.async{ self?.playerStatus(item) }
            }
            periodic=player.addPeriodicTimeObserver(forInterval:CMTime(value:1,timescale:60),queue:.main){[weak self] _ in
                guard let self, self.dock.playing && !self.seeking else{return}
                self.sync()
            }
            atEnd=NotificationCenter.default.addObserver(forName:.AVPlayerItemDidPlayToEndTime,object:item,queue:.main){[weak self] _ in
                guard let self,self.dock.playing else{return}
                self.pause()
                self.seek(self.media.count-1)
            }
        }else{ready=true;idleStatus();refresh()}
    }
    func playerStatus(_ item:AVPlayerItem) {
        guard !closed else{return}
        if item.status == .failed {report(item.error?.localizedDescription ?? "Cannot play this file.",bad:true);return}
        if item.status == .readyToPlay && !ready {
            ready=true
            seek(notes.frame)
            idleStatus()
            guard notesFile==media.notesURL else {return}
            let event="Ready · \(media.count) frames · \(media.info) · \(media.session.thread ?? "local")"
            try? event.write(to:storeURL.appendingPathComponent("last-open.txt"),atomically:true,encoding:.utf8)
        }
    }
    func show(){ window.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true);window.makeFirstResponder(canvas) }
    func report(_ value:String,bad:Bool=false) {
        if value.hasPrefix("Queued") || value.hasPrefix("PDF saved") || value=="Feedback copied" {
            DispatchQueue.main.asyncAfter(deadline:.now()+5){ [weak self] in
                guard let self,!self.closed,self.dock.status.stringValue==value else{return}
                self.idleStatus()
            }
        }
        dock.status.stringValue=value;dock.status.toolTip=value
        dock.status.textColor=bad ? Ink.red.color:C.text
        dock.refresh()
    }
    func idleStatus(){
        report("")
    }
    func scheduleSave(){
        scheduled?.cancel()
        let work=DispatchWorkItem{[weak self] in _=self?.flush()}
        scheduled=work;DispatchQueue.main.asyncAfter(deadline:.now()+0.35,execute:work)
    }
    @discardableResult func flush()->Bool {
        scheduled?.cancel();scheduled=nil
        do{try notes.save(to:notesFile);return true}
        catch{report("Cannot save notes. "+error.localizedDescription,bad:true);return false}
    }
    func windowShouldClose(_ sender:NSWindow)->Bool {
        if busy || exporting {report("Please wait for the current action to finish.");return false}
        if dock.playing {pause()}
        if scheduled != nil && !flush(){
            let alert=NSAlert();alert.messageText="Notes could not be saved."
            alert.addButton(withTitle:"Keep open");alert.addButton(withTitle:"Close without saving")
            return alert.runModal() == .alertSecondButtonReturn
        }
        return true
    }
    func windowWillClose(_ notification:Notification) {
        if dock.playing {pause()}
        closed=true;player?.pause()
        if let periodic {player?.removeTimeObserver(periodic)}
        if let atEnd {NotificationCenter.default.removeObserver(atEnd)}
        observation=nil
        if scheduled != nil {flush()}
        dock.stage.screen.output.player=nil
        onClose?()
    }
    func windowDidResignKey(_ notification:Notification){canvas.endPan()}
    func windowDidChangeBackingProperties(_ notification:Notification){dock.stage.position()}
    func wire(){
        let d=dock
        d.collapse.fire={ [weak self] in self?.toggleDock() }
        d.play.fire={ [weak self] in self?.togglePlay() }
        d.prev.fire={ [weak self] in self?.step(-1) }
        d.next.fire={ [weak self] in self?.step(1) }
        d.earlier.fire={ [weak self] in self?.jump(-1) }
        d.later.fire={ [weak self] in self?.jump(1) }
        d.rail.move={ [weak self] in self?.seek($0) }
        d.mute.fire={ [weak self] in self?.mute() }
        d.zoomOut.fire={ [weak self] in self?.zoom(0.8) }
        d.zoomIn.fire={ [weak self] in self?.zoom(1.25) }
        d.zoom.fire={ [weak self] in self?.actual() }
        d.fitButton.fire={ [weak self] in self?.dock.stage.reset() }
        d.full.fire={ [weak self] in self?.window.toggleFullScreen(nil) }
        d.hand.fire={ [weak self] in self?.pan() }
        for (i,b) in d.tools.enumerated(){ b.fire={ [weak self] in self?.choose(Tool.allCases[i]) } }
        for (i,b) in d.colors.enumerated(){ b.fire={ [weak self] in self?.canvas.ink=Ink.allCases[i];self?.refresh() } }
        d.undo.fire={ [weak self] in self?.undo() }
        d.redo.fire={ [weak self] in self?.redo() }
        d.panel.fire={ [weak self] in self?.togglePanel() }
        d.close.fire=d.panel.fire
        d.previousMark.fire={ [weak self] in self?.cycle(-1) }
        d.nextMark.fire={ [weak self] in self?.cycle(1) }
        d.remove.fire={ [weak self] in if let id=self?.selected {self?.remove(id)} }
        d.eye.fire={ [weak self] in self?.visibility() }
        d.pdf.fire={ [weak self] in self?.exportPDF() }
        d.send.fire={ [weak self] in self?.submit() }
        d.general.begin={ [weak self] in self?.pause() }
        d.general.edit={ [weak self] value in
            self?.notes.comment=value;self?.dock.updateNoteButton(value);self?.changed()
        }
        d.general.finish={ [weak self] in
            guard let self else{return}
            self.dock.showGeneral=false
            self.dock.refresh()
            self.window.makeFirstResponder(self.canvas)
        }
        d.addComment.fire={ [weak self] in self?.choose(.note) }
        d.scope.fire={ [weak self] in
            guard let self else{return}
            self.window.makeFirstResponder(self.canvas)
            self.pause()
            let dock=self.dock
            dock.showGeneral.toggle()
            dock.refresh()
            dock.layoutSubtreeIfNeeded()
            if dock.showGeneral {self.window.makeFirstResponder(dock.general)}
        }
        d.local.begin={ [weak self] in self?.pause() }
        d.local.edit={ [weak self] value in if let id=self?.selected{self?.edit(id,value)} }
        canvas.add={ [weak self] in self?.add($0) }
        canvas.select={ [weak self] in self?.focus($0) }
        canvas.toggle=d.play.fire
        canvas.prepare={ [weak self] in
            guard let self,self.ready,!self.seeking else{return false}
            self.pause()
            self.canvas.hiddenMarks=false
            self.refresh()
            return true
        }
    }
    func zoom(_ by:CGFloat){dock.stage.zoom(dock.stage.factor*by)}
    func actual(){dock.stage.zoom(dock.stage.factor/max(0.001,dock.stage.pixels))}
    func pan(){
        canvas.hand.toggle()
        dock.hand.active=canvas.hand
        window.invalidateCursorRects(for:canvas)
        refresh()
    }
    func visibility(){canvas.hiddenMarks.toggle();refresh()}
    func toggleDock(){
        window.makeFirstResponder(canvas)
        if dock.expanded && dock.panelOpen {togglePanel()}
        dock.expanded.toggle()
        canvas.editing=dock.expanded
        window.invalidateCursorRects(for:canvas)
        dock.collapse.icon=dock.expanded ? "chevron.up":"pencil"
        dock.collapse.caption=dock.expanded ? "Collapse":"Review"
        dock.collapse.toolTip=dock.expanded ? "Hide review tools (R)":"Show review tools (R)"
        if dock.expanded {pause()}
        refresh()
    }
    private var shiftedLeft:CGFloat=0
    private func reserveCommentsSpace() {
        guard !window.styleMask.contains(.fullScreen), let screen=window.screen else{return}
        let visible=screen.visibleFrame
        var rect=window.frame
        let extra=min(Dock.sidebarWidth,floor(visible.width-rect.width))
        guard extra>=250 else{return}
        shiftedLeft=max(0,rect.maxX+extra-visible.maxX)
        rect.origin.x -= shiftedLeft
        rect.size.width += extra
        dock.extraWidth=extra
        window.contentMinSize.width=610+extra
        window.setFrame(rect,display:true)
    }
    private func releaseCommentsSpace() {
        guard dock.extraWidth>0 else{return}
        var rect=window.frame
        rect.size.width -= dock.extraWidth
        rect.origin.x += shiftedLeft
        if let visible=window.screen?.visibleFrame {
            rect.origin.x=max(visible.minX,min(rect.minX,visible.maxX-rect.width))
        }
        dock.extraWidth=0
        shiftedLeft=0
        window.contentMinSize.width=610
        window.setFrame(rect,display:true)
    }
    func windowWillEnterFullScreen(_ notification:Notification) {
        releaseCommentsSpace()
    }
    func windowDidExitFullScreen(_ notification:Notification) {
        if dock.panelOpen {reserveCommentsSpace()}
    }
    func togglePanel(){
        window.makeFirstResponder(canvas)
        dock.showGeneral=false
        dock.panelOpen.toggle()
        if dock.panelOpen {reserveCommentsSpace()} else {releaseCommentsSpace()}
        refresh();dock.layoutSubtreeIfNeeded()
        if dock.panelOpen,let row=dock.rows.first(where:{$0.id==selected}) {row.scrollToVisible(row.bounds)}
    }
    func mute(){
        guard media.audio,let player else{return}
        player.isMuted.toggle()
        dock.mute.icon=player.isMuted ? "speaker.slash.fill":"speaker.wave.2"
        dock.mute.toolTip=player.isMuted ? "Unmute (M)":"Mute (M)"
    }
    func sync(){
        guard let player,!seeking else{return}
        let n=media.frame(at:player.currentTime().seconds)
        if notes.frame != n {notes.frame=n;displayFrame()}
    }
    func pause(){
        guard dock.playing else{return}
        player?.pause();sync();dock.playing=false
        refresh();scheduleSave()
    }
    func togglePlay(){
        guard let player,ready else{return}
        window.makeFirstResponder(canvas)
        if dock.playing {pause();return}
        if notes.frame==media.count-1 {seek(0)}
        dock.showGeneral=false
        dock.playing=true
        refresh()
        if !seeking {player.play()}
    }
    func seek(_ index:Int){
        guard ready,let player else{return}
        window.makeFirstResponder(canvas)
        dock.showGeneral=false
        pause()
        let frame=max(0,min(media.count-1,index))
        notes.frame=frame
        canvas.draft=nil
        seekID+=1;let ticket=seekID
        seeking=true
        refresh()
        player.seek(to:media.times[frame],toleranceBefore:.zero,toleranceAfter:.zero){ [weak self] success in
            DispatchQueue.main.async{
                guard let self,self.seekID==ticket,!self.closed else{return}
                self.seeking=false
                if !success {self.pause();self.sync();self.report("Seek interrupted.",bad:true)}
                else if self.dock.playing {self.player?.play()}
            }
        }
        scheduleSave()
    }
    func step(_ delta:Int){pause();seek(notes.frame+delta)}
    func jump(_ delta:Int){pause();if let frame=notes.jump(delta){seek(frame)}}
    func choose(_ tool:Tool){
        guard ready else{return}
        if !dock.expanded{toggleDock()}
        if canvas.hand {pan()}
        window.makeFirstResponder(canvas)
        canvas.hiddenMarks=false
        if tool == .note {
            pause()
            add(Mark(frame:notes.frame,tool:.note,color:canvas.ink,xy:[]))
        }else {canvas.tool=tool;refresh()}
    }
    func record(){
        history.append(notes.marks)
        if history.count>70 {history.removeFirst()}
        future.removeAll()
    }
    func changed(){
        scheduleSave()
        refreshSend()
        if dock.status.stringValue.hasPrefix("Queued") || dock.status.stringValue.hasPrefix("PDF saved") {idleStatus()}
    }
    func add(_ m:Mark) {
        record()
        dock.showGeneral=false
        notes.marks.append(m)
        selected=m.id
        changed();rebuild()
        if m.tool == .pin || m.tool == .note {focus(m.id)}
        else if dock.panelOpen,let row=dock.rows.first(where:{$0.id==m.id}) {
            dock.layoutSubtreeIfNeeded()
            row.scrollToVisible(row.bounds)
        }
    }
    func remove(_ id:UUID) {
        window.makeFirstResponder(canvas)
        record();notes.marks.removeAll{$0.id==id}
        changed();rebuild()
    }
    func undo(){
        guard let old=history.popLast() else{return}
        window.makeFirstResponder(canvas)
        future.append(notes.marks);notes.marks=old;changed();rebuild()
    }
    func redo(){
        guard let old=future.popLast() else{return}
        window.makeFirstResponder(canvas)
        history.append(notes.marks);notes.marks=old;changed();rebuild()
    }
    func edit(_ id:UUID,_ value:String) {
        guard let idx=notes.marks.firstIndex(where:{$0.id==id}) else{return}
        notes.marks[idx].text=value
        if let row=dock.rows.first(where:{$0.id==id}){
            if row.note.currentEditor()==nil {row.note.stringValue=value}
            row.note.toolTip=value
        }
        if selected==id && dock.local.currentEditor()==nil {dock.local.stringValue=value}
        changed()
    }
    func cycle(_ step:Int){
        let marks=atFrame
        guard let idx=marks.firstIndex(where:{$0.id==selected}) else{return}
        focus(marks[(idx+marks.count+step)%marks.count].id)
    }
    func focus(_ id:UUID,edit:Bool=true,reveal:Bool=true){
        guard let mark=notes.marks.first(where:{$0.id==id}) else{return}
        window.makeFirstResponder(canvas)
        pause()
        if notes.frame != mark.frame {seek(mark.frame)}
        selected=id
        dock.showGeneral=false
        canvas.hiddenMarks=false
        refresh()
        dock.layoutSubtreeIfNeeded()
        if dock.panelOpen {
            if let row=dock.rows.first(where:{$0.id==id}){
                if reveal {row.scrollToVisible(row.bounds)}
                if edit {window.makeFirstResponder(row.note)}
            }
        }else if edit {window.makeFirstResponder(dock.local)}
    }
    func rebuild(){
        let d=dock
        d.rows.forEach{$0.removeFromSuperview()};d.rows=[]
        var colors=[Int:NSColor]()
        let sorted=notes.marks.enumerated().sorted{a,b in a.element.frame==b.element.frame ? a.offset<b.offset:a.element.frame<b.element.frame}
        for (i,m) in sorted {
            if colors[m.frame]==nil {colors[m.frame]=m.color.color}
            let row=NoteRow(m,number:i+1,video:media.isVideo)
            let id=m.id
            row.jump.fire={ [weak self] in self?.focus(id) }
            row.remove.fire={ [weak self] in self?.remove(id) }
            // Navigate before AppKit places the caret, even without typing.
            row.note.onClick={ [weak self] in self?.focus(id,edit:false,reveal:false) }
            row.note.edit={ [weak self] in self?.edit(id,$0) }
            d.list.addSubview(row)
            d.rows.append(row)
        }
        d.empty.isHidden = !notes.marks.isEmpty
        d.rail.markers=colors
        d.panel.caption=String(notes.marks.count)
        d.commentTitle.stringValue="Comments   ·   \(notes.marks.count)"
        canvas.marks=notes.marks
        refresh()
    }
    func displayFrame(){
        let d=dock,f=notes.frame
        d.rail.current=f;d.currentFrameLabel.stringValue=String(f+1)
        d.counter.stringValue="Frame \(f+1) / \(media.count)"
        d.prev.isEnabled=ready && f>0;d.next.isEnabled=ready && f<media.count-1
        canvas.frameIndex=f;canvas.needsDisplay=true
        d.addComment.isEnabled=ready
        let commentTitle = media.isVideo ? (d.playing ? "Comment on this frame" : "Comment on frame \(f+1)") : "Add a comment"
        if d.addComment.caption != commentTitle {
            d.addComment.caption=commentTitle
            d.addComment.setAccessibilityLabel(commentTitle)
        }
        if !d.playing {
            let frameMarks=atFrame
            if !frameMarks.contains(where:{$0.id==selected}) {selected=frameMarks.first?.id}
            canvas.selected=selected
            d.hasInline = !frameMarks.isEmpty;d.several=frameMarks.count>1
            if let n=notes.marks.firstIndex(where:{$0.id==selected}){
                let m=notes.marks[n]
                d.numberLabel="#\(n+1)"
                d.markLabel=(media.isVideo ? "Frame \(f+1)" : m.tool.rawValue.capitalized)+" · "+d.numberLabel
                d.local.setAccessibilityLabel("Comment on "+d.markLabel)
                d.badge.textColor=m.color.color
                if d.local.currentEditor()==nil{d.local.stringValue=m.text}
            }
            for row in d.rows {row.background=row.id==selected ? rgb(0x263936):C.soft}
        }
    }
    var hasNewFeedback:Bool {
        lastSent?.comment != notes.comment || lastSent?.marks != notes.marks
    }
    func refreshSend(){
        dock.send.isEnabled=ready && !busy && notes.hasContent && hasNewFeedback
        dock.send.caption=busy ? "Sending…" : (media.session.thread==nil ? "Copy notes":"Send to chat")
    }
    func refresh(){
        let d=dock
        displayFrame()
        d.play.icon=d.playing ? "pause.fill":"play.fill"
        d.play.isEnabled=ready
        d.earlier.isEnabled=ready && !notes.marks.isEmpty
        d.later.isEnabled=d.earlier.isEnabled
        d.panel.active=d.panelOpen
        for (i,b) in d.tools.enumerated(){b.active = !canvas.hand && canvas.tool==Tool.allCases[i];b.isEnabled=ready}
        for (i,b) in d.colors.enumerated(){b.active=canvas.ink==Ink.allCases[i]}
        d.undo.isEnabled = !history.isEmpty
        d.redo.isEnabled = !future.isEmpty
        d.pdf.isEnabled=ready && !exporting
        d.eye.icon=canvas.hiddenMarks ? "eye.slash":"eye"
        d.eye.active=canvas.hiddenMarks
        d.eye.toolTip=canvas.hiddenMarks ? "Show annotations (V)":"Hide annotations (V)"
        refreshSend();d.refresh()
    }
    func submit(){
        guard ready,!busy else{return}
        window.makeFirstResponder(canvas);pause()
        guard notes.hasContent,hasNewFeedback else{return}
        let s=media.session
        do{
            let message=try Delivery.payload(media,notes)
            guard s.thread != nil else{
                let board=NSPasteboard.general;board.clearContents()
                board.setString(message,forType:.string);report("Feedback copied");return
            }
            let snapshot=notes
            busy=true;refreshSend();report("Sending…")
            flush()
            DispatchQueue.global(qos:.userInitiated).async {
                let result=Result{try Delivery.queue(s,message:message)}
                DispatchQueue.main.async{
                    self.busy=false
                    switch result{
                    case .success:
                        self.lastSent=snapshot
                        let opened=Delivery.focus(s)
                        self.report(opened ? "Queued for the original chat" : "Queued · Open the original chat to continue")
                    case .failure(let e): self.report(e.localizedDescription,bad:true)
                    }
                    self.refreshSend()
                }
            }
        }catch{report(error.localizedDescription,bad:true)}
    }
    func exportPDF(){
        guard ready,!exporting else{return}
        window.makeFirstResponder(canvas)
        pause()
        let panel=NSSavePanel()
        panel.allowedContentTypes=[.pdf]
        let baseName=media.session.url.deletingPathExtension().lastPathComponent+"-review"
        var filename=baseName+".pdf", suffix=2
        let downloads=FileManager.default.urls(for:.downloadsDirectory,in:.userDomainMask).first
        if let downloads {
            while FileManager.default.fileExists(atPath:downloads.appendingPathComponent(filename).path){
                filename=baseName+"-\(suffix).pdf";suffix+=1
            }
        }
        panel.nameFieldStringValue=filename
        panel.directoryURL=downloads
        panel.beginSheetModal(for:window){[weak self] answer in
            guard let self,answer == .OK,let url=panel.url else{return}
            self.writePDF(url)
        }
    }
    func writePDF(_ url:URL) {
        guard !FileManager.default.fileExists(atPath:url.path) else {
            report("That file already exists. Choose a new PDF name.",bad:true)
            return
        }
        let snapshot=notes,source=media
        exporting=true;refresh();report("Exporting PDF…")
        DispatchQueue.global(qos:.userInitiated).async{
            let result=Result{try PDFReport.render(source,snapshot,to:url)}
            DispatchQueue.main.async{
                self.exporting=false;self.refresh()
                switch result {
                case .success:self.report("PDF saved · "+url.lastPathComponent)
                case .failure(let e):self.report(e.localizedDescription,bad:true)
                }
            }
        }
    }
    func key(_ event:NSEvent)->Bool {
        let cmd=event.modifierFlags.contains(.command), shift=event.modifierFlags.contains(.shift)
        let char=event.charactersIgnoringModifiers?.lowercased() ?? ""
        if cmd && event.keyCode==36 {submit();return true}
        if window.firstResponder is NSTextView {return false}
        if cmd {
            if char=="z"{shift ? redo():undo();return true}
            if char=="e"{exportPDF();return true}
            return false
        }
        if event.modifierFlags.contains(.control) || event.modifierFlags.contains(.option){return false}
        switch event.keyCode{
        case 123,124:
            let direction=event.keyCode==123 ? -1:1
            shift ? jump(direction):step(direction)
        case 49:togglePlay()
        case 53:
            if canvas.draft != nil {canvas.draft=nil;canvas.needsDisplay=true}
            else if dock.panelOpen && dock.expanded {togglePanel()}
            else if window.styleMask.contains(.fullScreen) {window.toggleFullScreen(nil)}
            else if dock.expanded{toggleDock()}
        default:
            switch char{
            case "p":choose(.pin)
            case "a":choose(.arrow)
            case "e":choose(.ellipse)
            case "b":choose(.brush)
            case "n":choose(.note)
            case "c":if !dock.expanded {toggleDock()};togglePanel()
            case "f":window.toggleFullScreen(nil)
            case "v":visibility()
            case "r":toggleDock()
            case "m":mute()
            case "h":pan()
            case "0":dock.stage.reset()
            case "1":actual()
            case "+","=":zoom(1.25)
            case "-":zoom(0.8)
            default:return false
            }
        }
        return true
    }
}

import AppKit
import PDFKit
import AVFoundation

func wait(_ predicate:()->Bool,_ hint:String) throws {
    let end=Date().addingTimeInterval(10)
    while !predicate() && Date()<end {RunLoop.main.run(until:Date().addingTimeInterval(0.018))}
    guard predicate() else { throw Problem("Timed out: "+hint) }
}
func check(_ value:Bool,_ message:String) throws {
    if !value {throw Problem("Failed: "+message)}
}
func snap(_ v:NSView,_ url:URL) throws {
    v.layoutSubtreeIfNeeded();v.displayIfNeeded()
    let size=v.bounds.size
    let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:Int(size.width),pixelsHigh:Int(size.height),bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    v.cacheDisplay(in:v.bounds,to:rep)
    try rep.representation(using:.png,properties:[:])!.write(to:url)
}
func middlePan(_ c:Overlay) throws {
    let w=c.window!
    let stage=c.stage!
    let before=stage.shift, original=c.tool, marks=c.marks, frame=c.frameIndex
    let size=c.area.size
    let start=CGPoint(x:c.bounds.midX,y:c.bounds.midY)
    let end=CGPoint(x:start.x+24,y:start.y-14)
    func middle(_ type:NSEvent.EventType,_ p:CGPoint) throws -> NSEvent {
        // AppKit's mouseEvent factory sets buttonNumber to 0 for otherMouse events.
        // Construct a local test event only. Nothing is posted to the system.
        let screen=w.convertPoint(toScreen:c.convert(p,to:nil))
        let location=CGPoint(x:screen.x,y:NSScreen.screens[0].frame.maxY-screen.y)
        let kind:CGEventType=type == .otherMouseDown ? .otherMouseDown : type == .otherMouseUp ? .otherMouseUp : .otherMouseDragged
        let input=CGEvent(mouseEventSource:nil,mouseType:kind,mouseCursorPosition:location,mouseButton:.center)!
        let event=NSEvent(cgEvent:input)!
        try check(event.buttonNumber==2,"test event uses middle button (actual \(event.buttonNumber))")
        return event
    }
    c.otherMouseDown(with:try middle(.otherMouseDown,start))
    c.otherMouseDragged(with:try middle(.otherMouseDragged,end))
    c.otherMouseUp(with:try middle(.otherMouseUp,end))
    try check(stage.shift==CGPoint(x:before.x+24,y:before.y-14),"middle drag")
    try check(c.area.size==size && c.area==stage.screen.frame,"pan alignment")
    try check(c.marks==marks && c.tool==original && c.frameIndex==frame && c.draft==nil,"pan has no side effects")
    c.otherMouseDragged(with:try middle(.otherMouseDragged,start))
    try check(stage.shift==CGPoint(x:before.x+24,y:before.y-14),"released")
}

@main struct Tests {
    static func main() {
        do{try run()}catch{fputs("Test error: \(error)\n",stderr);exit(1)}
    }
    static func run()throws {
        let app=NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.finishLaunching()
        let root=URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
        let file=URL(fileURLWithPath:CommandLine.arguments[2])
        let session=try Session(file:file,thread:UUID().uuidString,title:"Test conversation")
        let m=try Media(session)
        print(m.info,m.count,m.clock(m.count-1))
        try check(m.count==71 && m.size==CGSize(width:1920,height:804),"source")
        try check(m.times.indices.allSatisfy{m.frame(at:m.times[$0].seconds)==$0 && abs(m.times[$0].seconds - Double($0)/25)<0.0001},"timestamps")
        let path=root.appendingPathComponent("notes.json")
        let r=try Review(m,notesFile:path)
        let d=r.dock
        r.window.setContentSize(NSSize(width:1120,height:684))
        r.window.orderFront(nil)
        try wait({r.ready && !r.seeking && d.stage.screen.output.isReadyForDisplay},"AVPlayer layer")
        try check(d.stage.frame.height>300 && d.stage.screen.output.videoRect.width>400,"stage")
        print("Video layer",d.stage.screen.output.videoRect)
        for i in Array(0..<71)+[69,32,0] {
            r.seek(i)
            try wait({!r.seeking},"frame \(i+1)")
            try check(d.currentFrameLabel.stringValue == String(i+1) && d.totalFramesLabel.stringValue == "71","timeline frame labels")
            try check(abs(r.player!.currentTime().seconds-m.times[i].seconds)<0.001,"seek to frame \(i+1)")
        }
        let c=r.canvas
        func stroke(_ tool:Tool,_ a:CGPoint,_ b:CGPoint)throws{
            r.choose(tool)
            d.layoutSubtreeIfNeeded()
            func mouse(_ type:NSEvent.EventType,_ p:CGPoint)->NSEvent{
                let target=c.convert(CGPoint(x:c.area.minX+p.x*c.area.width,y:c.area.minY+p.y*c.area.height),to:nil)
                return NSEvent.mouseEvent(with:type,location:target,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:r.window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:1)!
            }
            c.mouseDown(with:mouse(.leftMouseDown,a))
            c.mouseDragged(with:mouse(.leftMouseDragged,b))
            c.mouseUp(with:mouse(.leftMouseUp,b))
            try check(r.notes.marks.last?.tool==tool,"draw \(tool)")
        }
        if m.audio {r.mute();try check(r.player!.isMuted,"audio off"); r.mute();try check(!r.player!.isMuted,"audio on")}
        try middlePan(c)
        d.stage.reset()
        let beforePin=c.area, beforeRail=d.rail.frame
        try check(d.inline.isHidden && d.entry.isHidden && !d.addComment.isHidden && d.addComment.caption=="Comment on frame 1","idle action")
        d.scope.fire?()
        try check(!d.entry.isHidden && d.inline.isHidden && c.area==beforePin,"clip note before drawing")
        d.scope.fire?()
        try snap(d,root.appendingPathComponent("idle.png"))
        try stroke(.pin,CGPoint(x:0.22,y:0.32),CGPoint(x:0.22,y:0.32))
        d.layoutSubtreeIfNeeded()
        try check(c.area==beforePin && d.rail.frame==beforeRail && d.entry.isHidden && !d.inline.isHidden,"pin keeps viewport and timeline fixed")
        let first=r.notes.marks[0]
        try check(abs(first.xy[0].x-422.4)<2 && abs(first.xy[0].y-257.28)<2,"source coordinates")
        guard let noteEditor=d.local.currentEditor() as? NSTextView else {throw Problem("No inline editor")}
        noteEditor.insertText("Первая пометка",replacementRange:NSRange(location:0,length:0))
        try check(r.notes.marks[0].text=="Первая пометка","inline edit")
        d.scope.fire?()
        try check(!d.entry.isHidden && d.inline.isHidden && c.area==beforePin,"switch to general comment")
        guard let generalEditor=d.general.currentEditor() as? NSTextView else {throw Problem("No general editor")}
        generalEditor.insertText("Overview",replacementRange:NSRange(location:0,length:0))
        try check(d.scope.caption=="Done" && d.entire.stringValue=="Whole clip","whole clip indicator")
        try snap(d,root.appendingPathComponent("clip.png"))
        d.scope.fire?()
        try check(d.scope.icon=="circle.fill","saved note indicator")
        try check(d.local.stringValue=="Первая пометка" && d.entry.isHidden && r.notes.comment=="Overview","separate comments")
        r.window.makeFirstResponder(c)
        try middlePan(c)
        d.stage.reset()
        r.zoom(1.7)
        r.dock.stage.shift=CGPoint(x:20,y:12)
        r.dock.stage.position()
        try middlePan(c)
        let beforeArrow=c.area
        try stroke(.arrow,CGPoint(x:0.36,y:0.47),CGPoint(x:0.48,y:0.32))
        try check(abs(r.notes.marks[1].xy.last!.x-921.6)<2,"zoom coordinates")
        d.layoutSubtreeIfNeeded()
        try check(c.area==beforeArrow && d.rail.frame==beforeRail,"zoom and pan preserved for second mark")
        d.stage.reset()
        r.choose(.note)
        r.edit(r.selected!,"Frame note")
        r.seek(70)
        try wait({!r.seeking},"last")
        c.ink = .blue
        d.layoutSubtreeIfNeeded()
        try check(d.inline.isHidden && c.area==beforePin,"unmarked frame keeps position")
        try stroke(.ellipse,CGPoint(x:0.28,y:0.2),CGPoint(x:0.45,y:0.48))
        c.ink = .yellow
        try stroke(.brush,CGPoint(x:0.51,y:0.55),CGPoint(x:0.65,y:0.65))
        r.undo();try check(r.notes.marks.count==4,"undo")
        r.redo();try check(r.notes.marks.count==5,"redo")
        r.jump(-1);try wait({!r.seeking},"previous mark")
        try check(r.notes.frame==0,"previous")
        r.jump(1);try wait({!r.seeking},"next mark")
        try check(r.notes.frame==70,"next")
        let originalStage=d.stage.frame, originalArea=c.area, originalWindow=r.window.frame
        try check(d.status.isHidden && d.send.frame.maxY==d.bounds.height-6,"compact footer")
        r.togglePanel();d.layoutSubtreeIfNeeded()
        try check(d.stage.frame==originalStage && c.area==originalArea,"comments preserve video")
        try check(d.rows.count==5 && !d.sidebar.isHidden,"sidebar")
        if d.extraWidth>0 {
            try check(d.sidebar.frame.minX==d.stage.frame.maxX && d.sidebar.frame.height==d.bounds.height,"dedicated comments space")
        }
        let prior=c.area
        func clickRow(_ view:NSView) throws {
            view.scrollToVisible(view.bounds); d.layoutSubtreeIfNeeded()
            let pt=view.convert(CGPoint(x:view.bounds.midX,y:view.bounds.midY),to:nil)
            func event(_ type:NSEvent.EventType)->NSEvent {
                NSEvent.mouseEvent(with:type,location:pt,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:r.window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:1)!
            }
            guard let target=d.hitTest(d.superview!.convert(pt,from:nil)) else {throw Problem("Missing click target")}
            if view is Field {NSApp.postEvent(event(.leftMouseUp),atStart:true)}
            target.mouseDown(with:event(.leftMouseDown))
            try wait({!r.seeking},"comment click")
        }
        let row=d.rows.first!
        try check(row.hitTest(row.convert(CGPoint(x:row.remove.frame.midX,y:row.remove.frame.midY),to:row.superview)) === row.remove,"delete remains separate")
        try clickRow(row.label)
        try check(r.notes.frame==0 && r.selected==first.id,"annotation number seeks")
        try clickRow(d.rows.last!.note)
        try check(r.notes.frame==70,"text seeks to last frame")
        try clickRow(d.rows[1])
        try check(r.notes.frame==0 && r.selected==d.rows[1].id,"background click selects comment")
        try clickRow(d.rows.last!.note)
        try clickRow(row.note)
        try check(r.notes.frame==0 && r.selected==first.id && c.area==prior,"text click seeks before editing")
        guard let sidebarEditor=d.rows.first!.note.currentEditor() as? NSTextView else {throw Problem("No sidebar editor")}
        sidebarEditor.insertText("Review test · Пример",replacementRange:NSRange(location:0,length:(sidebarEditor.string as NSString).length))
        r.window.makeFirstResponder(c)
        r.refresh()
        try check(r.notes.frame==0 && r.notes.marks.first?.text=="Review test · Пример","side edit")
        d.general.stringValue="General feedback";d.general.edit?(d.general.stringValue)
        try snap(d,root.appendingPathComponent("dock.png"))
        try check(!d.inline.isHidden && d.entry.isHidden && d.rows.first!.note.stringValue==d.local.stringValue && d.badge.stringValue=="Frame 1 · #1" && d.local.stringValue=="Review test · Пример","selected mark and sidebar sync")
        var sent=r.notes
        sent.frame=2
        r.lastSent=sent;r.refreshSend()
        try check(!d.send.isEnabled,"navigation alone cannot resend unchanged comments")
        r.lastSent=nil;r.refreshSend()
        r.togglePanel();d.layoutSubtreeIfNeeded()
        try check(r.window.frame==originalWindow && d.stage.frame==originalStage,"restore window")
        try check(d.local.stringValue=="Review test · Пример","inline sync")
        r.toggleDock();d.layoutSubtreeIfNeeded();try check(!c.editing && d.send.isHidden,"collapse")
        try middlePan(c)
        d.stage.reset()
        r.toggleDock();r.window.setContentSize(NSSize(width:646,height:530))
        d.layoutSubtreeIfNeeded()
        try check(d.local.bounds.width>110 && !d.inline.frame.intersects(d.scope.frame) && !d.scope.frame.intersects(d.send.frame),"compact controls fit")
        try snap(d,root.appendingPathComponent("narrow.png"))
        let narrowStage=d.stage.frame
        r.togglePanel()
        try check(d.stage.frame==narrowStage,"narrow layout keeps toolbar rows")
        r.togglePanel()
        if let screen=r.window.screen {
            r.window.setContentSize(NSSize(width:screen.visibleFrame.width,height:530))
            d.layoutSubtreeIfNeeded()
            let wideStage=d.stage.frame
            r.togglePanel()
            try check(d.extraWidth==0 && !d.sidebar.isHidden && d.stage.frame==wideStage,"overlay at screen width")
            r.togglePanel()
        }
        try check(r.flush(),"flush")
        let restored=try Notes.restore(path,count:71)
        try check(restored==r.notes,"persistence")
        let snapshots=root.appendingPathComponent("snapshots")
        let message=try Delivery.payload(m,restored,snapshots:snapshots)
        try check(message.contains("Весь ролик · ") && message.contains("Review test") && message.contains("Кадр 71 · 00:02.800") && !message.contains(session.file),"feedback payload")
        let brief=try Delivery.payload(m,Notes(marks:[first]),snapshots:snapshots)
        try check(brief.contains("метка") && !brief.contains("Полные данные"),"short feedback")
        var dense=restored
        dense.marks[dense.marks.count-1].xy=Array(repeating:CGPoint(x:333.4,y:123.75),count:1000)
        let compact=try Delivery.payload(m,dense,snapshots:snapshots)
        try check(compact.contains("кисть") && compact.utf8.count<1600 && !compact.contains("[["),"readable brush")
        let paths=try FileManager.default.contentsOfDirectory(at:snapshots,includingPropertiesForKeys:nil)
        let matched=paths.first{compact.contains($0.path)}!
        let package=try JSONSerialization.jsonObject(with:Data(contentsOf:matched)) as! [String:Any]
        let strokes=package["marks"] as! [[String:Any]]
        let points=strokes.last!["xy"] as! [[Double]]
        try check(points.count==1000 && points[0]==[333.4,123.75] && strokes.last!["frame"] as? Int == 71,"full geometry")
        let large=try Delivery.payload(m,Notes(comment:String(repeating:"А",count:64000)),snapshots:snapshots)
        try check(large.utf8.count<1000 && large.contains(".json"),"large message")
        let report=root.appendingPathComponent("report.pdf")
        try PDFReport.render(m,restored,to:report)
        let pdf=PDFDocument(url:report)!
        try check(pdf.pageCount==2 && (pdf.string ?? "").contains("Review test"),"PDF pages and text")
        let shot=pdf.page(at:0)!.thumbnail(of:CGSize(width:770,height:553),for:.mediaBox)
        try NSBitmapImageRep(data:shot.tiffRepresentation!)!.representation(using:.png,properties:[:])!.write(to:root.appendingPathComponent("pdf.png"))
        var many=restored
        many.comment=String(repeating:"Review comment — Правка. ",count:160)+"ENDMARK"
        let multi=root.appendingPathComponent("many.pdf")
        try PDFReport.render(m,many,to:multi)
        let longPDF=PDFDocument(url:multi)!
        try check(longPDF.pageCount>2 && (longPDF.string ?? "").contains("ENDMARK"),"PDF pagination")
        r.togglePlay()
        try wait({r.notes.frame>=4},"playback clock")
        r.pause()
        r.window.close()
        let imageURL=root.appendingPathComponent("fixture.png")
        let still=try Media(Session(file:imageURL))
        let single=try Review(still,notesFile:root.appendingPathComponent("local.json"))
        single.window.setContentSize(NSSize(width:975,height:620))
        single.window.orderFront(nil);single.dock.layoutSubtreeIfNeeded()
        try middlePan(single.canvas)
        let beforeStill=single.canvas.area
        single.togglePanel()
        try check(single.canvas.area==beforeStill && single.dock.sidebar.isHidden==false,"comments preserve image")
        single.togglePanel()
        single.dock.addComment.fire?()
        single.dock.layoutSubtreeIfNeeded()
        try check(single.canvas.area==beforeStill && !single.dock.inline.isHidden,"still note keeps pan and scale")
        try middlePan(single.canvas)
        single.edit(single.selected!,"Check registration")
        single.window.makeFirstResponder(single.canvas)
        try snap(single.dock,root.appendingPathComponent("image.png"))
        try PDFReport.render(still,single.notes,to:root.appendingPathComponent("still.pdf"))
        try check(single.dock.play.isHidden && single.dock.send.caption=="Copy notes","local image action")
        single.window.close()
        try Data([0]).write(to:imageURL)
        do{try still.session.validate();throw Problem("unexpected validation success")}catch{try check(error.localizedDescription.contains("changed"),"stale source denied")}
        print("PASS · stable viewport, middle pan, native playback, precise seeking, drawing, focus, timeline, edit, save, report, image and revision safety")
    }
}

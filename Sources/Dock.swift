import AppKit

final class NoteRow:Surface {
    let jump=Button("","Go to annotation")
    let remove=Button("xmark","Delete annotation")
    let note=Field("Add comment…")
    var label=Label()
    let id:UUID
    init(_ mark:Mark,number:Int,video:Bool){
        id=mark.id
        super.init(frame:.zero)
        background=C.soft;radius=8
        jump.icon=mark.tool.symbol
        jump.caption=video ? "Frame \(mark.frame+1)" : mark.tool.rawValue.capitalized
        jump.tint=mark.color.color
        note.stringValue=mark.text
        note.toolTip=mark.text
        label.stringValue="#\(number)"
        label.alignment = .right
        addSubview(jump);addSubview(remove);addSubview(note);addSubview(label)
    }
    required init?(coder:NSCoder){fatalError()}
    override func hitTest(_ point:NSPoint)->NSView? {
        let hit=super.hitTest(point)
        return hit === label ? self:hit
    }
    override func mouseDown(with event:NSEvent){jump.fire?()}
    override func layout(){
        super.layout()
        jump.place(2,2,111,28)
        label.place(bounds.width-86,9,47,18)
        remove.place(bounds.width-33,2,30,27)
        note.place(12,35,bounds.width-24,20)
    }
}
final class Dock:Surface {
    let stage=Stage(frame:.zero)
    let collapse=Button("chevron.up","Hide review tools (R)","Collapse")
    let nameLabel=Label("",13,C.text,.medium)
    let details=Label()
    let zoomOut=Button("minus.magnifyingglass","Zoom out (−)")
    let zoomIn=Button("plus.magnifyingglass","Zoom in (+)")
    let zoom=Button("","Actual pixels (1)")
    let fitButton=Button("","Fit to window (0)","Fit")
    let hand=Button("hand.raised","Pan (H), middle-drag or Option-drag")
    let full=Button("arrow.up.left.and.arrow.down.right","Full screen (F)")
    let rail=Rail(frame:.zero)
    let currentFrameLabel=Label(),totalFramesLabel=Label()
    let play=Button("play.fill","Play / Pause (Space)")
    let earlier=Button("chevron.left","Previous marked frame (Shift + Left)")
    let prev=Button("","Previous frame (Left)","−1")
    let next=Button("","Next frame (Right)","+1")
    let later=Button("chevron.right","Next marked frame (Shift + Right)")
    let counter=Label("",12,C.ink)
    let mute=Button("speaker.wave.2","Mute (M)")
    let tools=[Button("pencil","Brush (B)"),Button("arrow.up.right","Arrow (A)"),Button("circle","Ellipse (E)"),Button("mappin","Pin (P)"),Button("text.bubble","Add frame comment (N)")]
    let colors=Ink.allCases.map{color -> Button in
        let b=Button("",color.rawValue.capitalized);b.swatch=color.color;return b
    }
    let undo=Button("arrow.uturn.backward","Undo (⌘Z)")
    let redo=Button("arrow.uturn.forward","Redo (⇧⌘Z)")
    let eye=Button("eye","Hide annotations (V)")
    let pdf=Button("arrow.down.doc","Export annotated PDF (⌘E)","PDF")
    let panel=Button("bubble.left","Comments (C)","0")
    let entry=Surface(frame:.zero)
    let general=Field("Add a note for the whole clip…")
    let entire=Label("Whole clip",12,C.mint,.medium)
    let addComment=Button("plus","Add a comment here (N)","Comment")
    let send=Button("arrow.up","Send to original chat (⌘Return)","Send to chat")
    let status=Label("",11.5)
    let sidebar=Surface(frame:.zero)
    let close=Button("xmark","Close comments")
    let commentTitle=Label("Comments",13,C.text,.semibold)
    let scroll=NSScrollView()
    let list=Surface(frame:.zero)
    var rows=[NoteRow]()
    let empty=Label("No annotations yet")
    let inline=Surface(frame:.zero)
    let scope=Button("note.text","Edit clip note","Clip note")
    var showGeneral=false
    let badge=Label("",12,C.ink,.medium)
    let local=Field("Add a comment…")
    let remove=Button("trash","Delete annotation")
    let previousMark=Button("chevron.left","Previous annotation on this frame")
    let nextMark=Button("chevron.right","Next annotation on this frame")
    let dividers=(0..<3).map{_ in Surface(frame:.zero)}
    let video:Bool
    var expanded=true
    var panelOpen=false
    var extraWidth:CGFloat=0
    static let sidebarWidth:CGFloat=300
    var numberLabel=""
    var markLabel=""
    var hasInline=false
    var several=false
    var playing=false
    var transport:[NSView] {[play,earlier,prev,next,later,counter,mute]}
    var bar:[NSView] {tools+colors+[undo,redo,eye,pdf]}
    init(_ media:Media) {
        video=media.isVideo
        super.init(frame:.zero)
        wantsLayer=true
        background=C.base
        stage.sourceSize=media.size
        stage.canvas.image=media.image
        stage.screen.isHidden = !video
        nameLabel.stringValue=media.session.url.lastPathComponent
        nameLabel.toolTip=media.session.file
        details.stringValue=media.info
        rail.count=media.count
        currentFrameLabel.font=mono(11);totalFramesLabel.font=mono(11);counter.font=mono(12)
        totalFramesLabel.alignment = .right;totalFramesLabel.stringValue=String(media.count)
        send.toolTip="Send to "+media.session.title+" (⌘Return)"
        rail.toolTip="Drag to scrub · Left / Right to step · Shift + Left / Right for marked frames"
        send.primary=true
        if media.session.thread==nil {send.icon="doc.on.doc";send.caption="Copy notes";send.toolTip="Copy feedback. This file was opened without a conversation."}
        entry.background=C.soft;entry.radius=8;entry.addSubview(general);entry.addSubview(entire)
        if !video {
            entire.stringValue="Whole image"
            general.placeholderString="Add a note for the whole image…"
            general.setAccessibilityLabel("Whole image note")
            scope.caption="Image note"
        }
        addComment.tint=C.ink
        sidebar.background=C.panel
        inline.background=C.soft;inline.radius=8
        collapse.tint=C.mint
        zoom.tint=C.dim
        mute.isEnabled=media.audio
        if !media.audio {mute.icon="speaker.slash";mute.toolTip="No audio track"}
        for d in dividers {d.background=C.line}
        let header:[NSView]=[collapse,nameLabel,details,zoomOut,zoomIn,zoom,fitButton,hand,full]
        let foot:[NSView]=[stage,rail,currentFrameLabel,totalFramesLabel,entry,send,panel,status,sidebar,inline,scope,addComment]
        for item in header+foot+transport+bar+dividers{addSubview(item)}
        for item in [close,commentTitle,scroll,empty] as [NSView]{sidebar.addSubview(item)}
        for item in [badge,local,remove,previousMark,nextMark] as [NSView]{inline.addSubview(item)}
        scroll.hasVerticalScroller=true;scroll.autohidesScrollers=true;scroll.drawsBackground=false;scroll.documentView=list
        stage.changed={ [weak self] value in
            let s="\(Int((value*100).rounded()))%"
            if self?.zoom.caption != s {self?.zoom.caption=s}
            self?.fitButton.active = self?.stage.factor==1
        }
    }
    required init?(coder:NSCoder){fatalError()}
    private var hasNote=false
    func updateNoteButton(_ comment:String){
        hasNote = !comment.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
        let name=video ? "Clip note":"Image note"
        updateScope()
        scope.toolTip=hasNote ? name+" · "+String(comment.prefix(140)) : "Add a note for the whole "+(video ? "clip":"image")
    }
    private func updateScope(){
        let name=video ? "Clip note":"Image note"
        scope.icon=showGeneral ? "checkmark" : (hasNote ? "circle.fill":"")
        scope.caption=showGeneral ? "Done":name
        scope.active=showGeneral
        scope.tint=hasNote ? C.mint:C.dim
        scope.setAccessibilityLabel(showGeneral ? "Done" : name+(hasNote ? ", saved":""))
    }
    func refresh(){needsLayout=true}
    override func layout(){
        super.layout()
        let h=bounds.height
        let w=bounds.width-extraWidth
        guard w>0,h>0 else{return}
        let sidebarOn=expanded && panelOpen
        let side=extraWidth>0 ? extraWidth:Self.sidebarWidth
        let showInline=hasInline && expanded && !showGeneral && !playing
        let two=video && expanded && w<894
        let hasTimeline=video
        let footer:CGFloat=expanded ? 52:0
        let barHeight:CGFloat=(expanded || video) ? (two ? 80:42):0
        let railHeight:CGFloat=hasTimeline ? 28:0
        // Playback, drawing and editing all share a single, fixed-height footer.
        let sh=h-42-footer-barHeight-railHeight
        let barY=sh+42+railHeight
        stage.place(0,0,w,sh)
        sidebar.isHidden = !sidebarOn
        if sidebarOn {
            let sideHeight=extraWidth>0 ? h:sh
            sidebar.place(bounds.width-side,0,side,sideHeight)
            close.place(8,7,30,30);commentTitle.place(44,14,side-52,20)
            scroll.place(0,44,side,sideHeight-44)
            empty.place(16,54,side-24,22)
            list.place(0,0,side,max(sideHeight-44,CGFloat(rows.count)*69))
            for (i,row) in rows.enumerated(){row.place(10,CGFloat(i)*69,side-26,62)}
        }
        let y=sh+5
        collapse.place(9,y,expanded ? 105:88,32)
        full.place(w-43,y,32,32);hand.place(w-76,y,32,32)
        fitButton.place(w-117,y,40,32)
        zoomIn.place(w-150,y,32,32);zoom.place(w-207,y,56,32);zoomOut.place(w-240,y,32,32)
        let dx:CGFloat=w>800 ? 188:0
        details.alignment = .right
        details.place(w-254-dx,y+8,dx,20)
        nameLabel.alignment = .right
        status.isHidden=status.stringValue.isEmpty
        nameLabel.isHidden = !status.isHidden
        details.isHidden = dx==0 || !status.isHidden
        status.place(116,y+7,w-367,20)
        nameLabel.place(116,y+7,w-381-dx,20)
        for v in [rail,currentFrameLabel,totalFramesLabel] as [NSView] {v.isHidden = !video}
        if hasTimeline {
            currentFrameLabel.place(18,sh+48,78,18)
            rail.place(94,sh+42,w-188,28)
            totalFramesLabel.place(w-96,sh+48,78,18)
        }
        for item in transport {item.isHidden = !video}
        if video{
            var x:CGFloat=(two || !expanded) ? (w-338)/2:10
            for (i,v) in transport.enumerated(){
                let widths:[CGFloat]=[38,30,34,34,30,126,34]
                let width=widths[i]
                v.place(x,barY+(i==5 ? 13:4),width,i==5 ? 19:34)
                x+=width+2
            }
            counter.alignment = .center
        }
        for v in bar {v.isHidden = !expanded}
        for v in dividers {v.isHidden = !expanded}
        if expanded {
            let by=barY+(two ? 42:4)
            let bw:CGFloat=34
            let toolWidth:CGFloat=5*bw+4*29+3*bw+3*19+73
            var x:CGFloat=(two || !video) ? (w-toolWidth)/2:w-12-toolWidth
            for v in tools {v.place(x,by,bw,34);x+=bw}
            func split(_ i:Int){dividers[i].place(x+9,by+8,1,18);x+=19}
            split(0)
            for v in colors {v.place(x,by,29,34);x+=29}
            split(1)
            for v in [undo,redo,eye] {v.place(x,by,bw,34);x+=bw}
            split(2);pdf.place(x,by,73,34)
        }
        inline.isHidden = !showInline
        entry.isHidden = !expanded || !showGeneral
        addComment.isHidden = !expanded || showInline || showGeneral
        for v in [panel,send,scope] as [NSView] {v.isHidden = !expanded}
        if expanded {
            panel.place(12,h-45,66,38)
            let scopeWidth:CGFloat=w<720 ? 95:112
            let fieldWidth=w-246-scopeWidth-6
            scope.place(85+fieldWidth+4,h-44,scopeWidth,36)
            updateScope()
            if showInline {
                inline.place(85,h-45,fieldWidth,38)
                let compact=fieldWidth<398
                let tag:CGFloat=compact ? 46:119
                badge.stringValue=compact ? numberLabel:markLabel
                badge.toolTip=markLabel
                badge.place(10,10,tag,19)
                let end=fieldWidth-(several ? 96:36)
                local.place(tag+14,10,end-tag-17,20)
                previousMark.isHidden = !several;nextMark.isHidden = !several
                previousMark.place(fieldWidth-94,3,30,32)
                nextMark.place(fieldWidth-64,3,30,32)
                remove.place(fieldWidth-34,3,32,32)
            } else if showGeneral {
                entry.place(85,h-45,fieldWidth,38)
                entire.place(10,10,86,20)
                general.place(99,10,fieldWidth-110,20)
            } else {
                addComment.place(85,h-45,min(212,fieldWidth),38)
            }
            send.place(w-153,h-46,141,40)
        }
    }
}

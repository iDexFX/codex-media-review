import AppKit
import AVFoundation

class Surface:NSView {
    override var isFlipped:Bool {true}
    var background:NSColor? {didSet{needsDisplay=true}}
    var radius:CGFloat=0
    override func draw(_ dirtyRect:NSRect) {
        if let background {fill(bounds,background,radius)}
    }
    func put<T:NSView>(_ item:T)->T {addSubview(item);return item}
}

extension NSView {
    func place(_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat) {
        let target=boxAt(x,y,w,h)
        if frame != target {frame=target}
    }
}
final class Label:NSTextField {
    init(_ title:String="",_ size:CGFloat=12,_ tint:NSColor=C.dim,_ bold:NSFont.Weight = .regular){
        super.init(frame:.zero)
        isEditable=false;isSelectable=false;isBordered=false;drawsBackground=false
        font=NSFont.systemFont(ofSize:size,weight:bold);textColor=tint
        stringValue=title
        usesSingleLineMode=true;lineBreakMode = .byTruncatingMiddle
        cell?.wraps=false
    }
    required init?(coder:NSCoder){fatalError()}
}
final class Button:NSButton {
    var fire:(()->Void)?
    var icon:String {didSet{needsDisplay=true}}
    var caption:String {didSet{needsDisplay=true}}
    var active=false {didSet{needsDisplay=true}}
    var primary=false
    var swatch:NSColor?
    var tint = C.ink
    var hovered=false {didSet{needsDisplay=true}}
    private var tracker:NSTrackingArea?
    init(_ symbol:String,_ hint:String,_ title:String="",_ callback:(()->Void)?=nil) {
        icon=symbol;caption=title;fire=callback
        super.init(frame:.zero)
        self.title=""
        isBordered=false
        setButtonType(.momentaryChange)
        target=self;action=#selector(press)
        toolTip=hint
        setAccessibilityLabel(hint)
        focusRingType = .default
    }
    required init?(coder:NSCoder){fatalError()}
    @objc func press(){if isEnabled{fire?()}}
    override var isFlipped:Bool {true}
    override func updateTrackingAreas(){
        if let tracker {removeTrackingArea(tracker)}
        tracker=NSTrackingArea(rect:.zero,options:[.inVisibleRect,.activeInKeyWindow,.mouseEnteredAndExited],owner:self,userInfo:nil)
        addTrackingArea(tracker!)
        super.updateTrackingAreas()
    }
    override func mouseEntered(with event:NSEvent){hovered=true}
    override func mouseExited(with event:NSEvent){hovered=false}
    override func draw(_ dirty:NSRect) {
        let fg=primary ? C.dark : active ? C.mint:tint
        let box=bounds.insetBy(dx:1,dy:1)
        if primary {fill(box,!isEnabled ? rgb(0x536e6a) : isHighlighted ? rgb(0x5bcab4) : hovered ? rgb(0xa6f1e2):C.mint,8)}
        else if active && swatch==nil {fill(box,C.mint.withAlphaComponent(0.13),7)}
        else if isEnabled && (hovered || isHighlighted){fill(box,NSColor.white.withAlphaComponent(isHighlighted ? 0.13:0.07),7)}
        if let color=swatch {
            let square=boxAt(bounds.midX-6.5,bounds.midY-6.5,13,13)
            color.setFill();NSBezierPath(ovalIn:square).fill()
            if active {
                let ring=NSBezierPath(ovalIn:square.insetBy(dx:-3.25,dy:-3.25))
                ring.lineWidth=1.5;color.setStroke();ring.stroke()
            }
            return
        }
        let color=isEnabled ? fg : fg.withAlphaComponent(0.33)
        let face=NSFont.systemFont(ofSize:13,weight:primary ? .semibold:.medium)
        let width=ceil((caption as NSString).size(withAttributes:[.font:face]).width)
        let dot=icon=="circle.fill"
        let gap:CGFloat=dot ? 13 : (icon.isEmpty ? 0 : (caption.isEmpty ? 16:22))
        let start=round((bounds.width-width-gap)/2)
        if dot {
            fill(boxAt(start,bounds.midY-3,6,6),color,3)
        } else if !icon.isEmpty,let img=NSImage(systemSymbolName:icon,accessibilityDescription:nil)?.withSymbolConfiguration(
            NSImage.SymbolConfiguration(pointSize:13.5,weight:.medium).applying(.init(paletteColors:[color]))) {
            let area=boxAt(start,bounds.midY-8,16,16)
            img.draw(in:fit(img.size,in:area),from:.zero,operation:.sourceOver,fraction:1,respectFlipped:true,hints:nil)
        }
        if !caption.isEmpty {text(caption,boxAt(start+gap,0,width+2,bounds.height),face,color)}
    }
}

final class Field:NSTextField,NSTextFieldDelegate {
    var edit:((String)->Void)?
    var onClick:(()->Void)?
    var begin:(()->Void)?
    var finish:(()->Void)?
    private var initial=""
    init(_ hint:String){
        super.init(frame:.zero)
        placeholderString=hint
        setAccessibilityLabel(hint)
        isBordered=false;drawsBackground=false;focusRingType = .none
        usesSingleLineMode=true;cell?.isScrollable=true
        font=NSFont.systemFont(ofSize:13);textColor=C.text;delegate=self
    }
    required init?(coder:NSCoder){fatalError()}
    override func mouseDown(with event:NSEvent){
        onClick?()
        super.mouseDown(with:event)
    }
    func controlTextDidBeginEditing(_ obj:Notification){initial=stringValue;begin?()}
    func controlTextDidChange(_ obj:Notification){edit?(stringValue)}
    func control(_ control:NSControl,textView:NSTextView,doCommandBy command:Selector)->Bool{
        if command == #selector(NSResponder.cancelOperation(_:)) {
            stringValue=initial;edit?(initial);window?.makeFirstResponder(nil);finish?();return true
        }
        if command == #selector(NSResponder.insertNewline(_:)) {window?.makeFirstResponder(nil);finish?();return true}
        return false
    }
}
final class Rail:Surface {
    var count=1
    var current=0 {didSet{needsDisplay=true}}
    var markers=[Int:NSColor]() {didSet{needsDisplay=true}}
    var move:((Int)->Void)?
    private func x(_ n:Int)->CGFloat {7+CGFloat(n)/CGFloat(max(count-1,1))*(bounds.width-14)}
    override func draw(_ dirtyRect:NSRect){
        let y=bounds.midY
        fill(boxAt(7,y-1.6,bounds.width-14,3.2),rgb(0x414650),1.6)
        fill(boxAt(7,y-1.6,x(current)-7,3.2),C.mint,1.6)
        for (frame,color) in markers {
            fill(boxAt(x(frame)-2.5,y-10,5,5),color,2.5)
        }
        fill(boxAt(x(current)-5,y-5,10,10),C.mint,5)
    }
    func track(_ e:NSEvent,snap:Bool){
        let p=convert(e.locationInWindow,from:nil)
        let raw=(p.x-7)/max(1,bounds.width-14)*CGFloat(max(count-1,0))
        var result=max(0,min(count-1,Int(raw.rounded())))
        if snap,let nearest=markers.keys.min(by:{abs(x($0)-p.x)<abs(x($1)-p.x)}),abs(x(nearest)-p.x)<5 {result=nearest}
        move?(result)
    }
    override func mouseDown(with event:NSEvent){track(event,snap:true)}
    override func mouseDragged(with event:NSEvent){track(event,snap:false)}
    override func resetCursorRects(){addCursorRect(bounds,cursor:.pointingHand)}
}
final class Screen:NSView {
    let output=AVPlayerLayer()
    override init(frame:NSRect){
        super.init(frame:frame)
        wantsLayer=true
        output.videoGravity = .resize
        output.backgroundColor=NSColor.black.cgColor
        layer?.addSublayer(output)
    }
    required init?(coder:NSCoder){fatalError()}
    override func layout(){super.layout();CATransaction.begin();CATransaction.setDisableActions(true);output.frame=bounds;CATransaction.commit()}
}
final class Stage:Surface {
    let screen=Screen(frame:.zero)
    let canvas=Overlay(frame:.zero)
    var sourceSize=CGSize(width:1,height:1)
    var factor:CGFloat=1
    var shift=CGPoint.zero
    var changed:((CGFloat)->Void)?
    var scale:CGFloat { fit(sourceSize,in:bounds).width/sourceSize.width*factor }
    var pixels:CGFloat { scale*(window?.backingScaleFactor ?? 1) }
    override init(frame:NSRect) {
        super.init(frame:frame)
        wantsLayer=true;layer?.masksToBounds=true;layer?.backgroundColor=C.well.cgColor
        addSubview(screen);addSubview(canvas)
        canvas.stage=self
        canvas.wantsLayer=true
    }
    required init?(coder:NSCoder){fatalError()}
    func zoom(_ by:CGFloat,center:CGPoint?=nil) {
        let old=factor
        factor=min(32,max(0.15,by))
        let p=center ?? CGPoint(x:bounds.midX,y:bounds.midY)
        let dx=p.x-bounds.midX,dy=p.y-bounds.midY
        shift=CGPoint(x:dx+(shift.x-dx)*factor/old,y:dy+(shift.y-dy)*factor/old)
        position()
    }
    func reset(){shift = .zero;factor=1;position()}
    func position() {
        guard bounds.width>0,bounds.height>0 else{return}
        let w=sourceSize.width*scale,h=sourceSize.height*scale
        // Allow panning at Fit and below. Keep at least half the smaller span visible.
        let sx=max(w,bounds.width)/2,sy=max(h,bounds.height)/2
        shift.x=min(sx,max(-sx,shift.x));shift.y=min(sy,max(-sy,shift.y))
        let area=boxAt(bounds.midX-w/2+shift.x,bounds.midY-h/2+shift.y,w,h)
        screen.frame=area
        canvas.frame=bounds;canvas.area=area;canvas.needsDisplay=true
        changed?(pixels)
    }
    override func layout(){super.layout();position()}
}

final class Overlay:Surface {
    weak var stage:Stage?
    var area=CGRect.zero
    var image:NSImage?
    var marks=[Mark]()
    var selected:UUID?
    var frameIndex=0
    var tool=Tool.brush
    var ink=Ink.red
    var hiddenMarks=false
    var editing=true
    var hand=false
    var draft:Mark?
    private var anchor:CGPoint?
    private var panButton:Int?
    var prepare:(()->Bool)?
    var add:((Mark)->Void)?
    var select:((UUID)->Void)?
    var toggle:(()->Void)?
    override var acceptsFirstResponder:Bool {true}
    override func draw(_ dirtyRect:NSRect){
        guard let stage else{return}
        if let image {image.draw(in:area,from:.zero,operation:.sourceOver,fraction:1,respectFlipped:true,hints:[.interpolation:NSImageInterpolation.high.rawValue])}
        guard editing && !hiddenMarks else{return}
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect:area).addClip()
        for (n,item) in marks.enumerated() where item.frame==frameIndex {
            Painter.paint(item,number:n+1,size:stage.sourceSize,in:area,selected:item.id==selected)
        }
        if let draft{Painter.paint(draft,number:marks.count+1,size:stage.sourceSize,in:area)}
        NSGraphicsContext.restoreGraphicsState()
    }
    func source(_ p:CGPoint)->CGPoint {
        let s=stage!.sourceSize
        return CGPoint(x:min(s.width-1,max(0,(p.x-area.minX)*s.width/area.width)),y:min(s.height-1,max(0,(p.y-area.minY)*s.height/area.height)))
    }
    override func resetCursorRects(){
        let normal:NSCursor=hand ? .openHand : (editing ? .crosshair:.arrow)
        addCursorRect(bounds,cursor:panButton != nil ? .closedHand : normal)
    }
    private func startPan(_ event:NSEvent) {
        guard panButton==nil,draft==nil else{return}
        anchor=convert(event.locationInWindow,from:nil)
        panButton=event.buttonNumber
        window?.invalidateCursorRects(for:self)
    }
    private func dragPan(_ event:NSEvent) {
        guard panButton==event.buttonNumber,let previous=anchor,let stage else{return}
        let p=convert(event.locationInWindow,from:nil)
        stage.shift.x+=p.x-previous.x
        stage.shift.y+=p.y-previous.y
        anchor=p
        stage.position()
    }
    func endPan(){
        guard panButton != nil else{return}
        panButton=nil
        anchor=nil
        window?.invalidateCursorRects(for:self)
    }
    override func otherMouseDown(with event:NSEvent){
        guard event.buttonNumber==2 else{return super.otherMouseDown(with:event)}
        startPan(event)
    }
    override func otherMouseDragged(with event:NSEvent){
        guard event.buttonNumber==2 else{return super.otherMouseDragged(with:event)}
        dragPan(event)
    }
    override func otherMouseUp(with event:NSEvent){
        guard event.buttonNumber==2 else{return super.otherMouseUp(with:event)}
        if panButton==2 {dragPan(event);endPan()}
    }
    override func mouseDown(with event:NSEvent){
        guard panButton==nil else{return}
        let p=convert(event.locationInWindow,from:nil)
        window?.makeFirstResponder(self)
        if hand || event.modifierFlags.contains(.option) {startPan(event);return}
        if !editing {toggle?();return}
        guard area.contains(p),prepare?() == true else{return}
        let pt=source(p)
        if !hiddenMarks,let pin=marks.last(where:{m in
            guard m.frame==frameIndex,m.tool == .pin,let a=m.xy.first else{return false}
            return hypot(a.x-pt.x,a.y-pt.y)*(stage?.scale ?? 1)<=12
        }) {select?(pin.id);return}
        draft=Mark(frame:frameIndex,tool:tool,color:ink,xy:[pt]);needsDisplay=true
    }
    override func mouseDragged(with event:NSEvent){
        let p=convert(event.locationInWindow,from:nil)
        if panButton != nil {dragPan(event);return}
        guard draft != nil else{return}
        let pt=source(p)
        switch draft!.tool {
        case .brush:
            if let last=draft?.xy.last,hypot(last.x-pt.x,last.y-pt.y)*(stage?.scale ?? 1)>0.65 {draft!.xy.append(pt)}
        case .pin:draft!.xy=[pt]
        default:let first=draft!.xy[0];draft!.xy=[first,pt]
        }
        needsDisplay=true
    }
    override func mouseUp(with event:NSEvent){
        if panButton != nil {if panButton==event.buttonNumber {dragPan(event);endPan()};return}
        guard draft != nil else{return}
        mouseDragged(with:event)
        guard let mark=draft else{return}
        draft=nil;needsDisplay=true
        if mark.tool == .arrow || mark.tool == .ellipse {
            let a=mark.xy[0],b=mark.xy.last!
            if hypot(b.x-a.x,b.y-a.y)*(stage?.scale ?? 1)<3{return}
        }
        add?(mark)
    }
    override func magnify(with event:NSEvent){
        guard let stage else{return}
        stage.zoom(stage.factor*(1+event.magnification),center:convert(event.locationInWindow,from:nil))
    }
    override func scrollWheel(with event:NSEvent){
        guard let stage else{return}
        if event.modifierFlags.contains(.command) || !event.hasPreciseScrollingDeltas {
            stage.zoom(stage.factor*exp(event.scrollingDeltaY*0.04),center:convert(event.locationInWindow,from:nil))
        }else{
            stage.shift.x+=event.scrollingDeltaX;stage.shift.y+=event.scrollingDeltaY;stage.position()
        }
    }
}

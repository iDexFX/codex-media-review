import AppKit
import AVFoundation

func rgb(_ n:Int) -> NSColor {
    NSColor(srgbRed:CGFloat(n>>16&255)/255,green:CGFloat(n>>8&255)/255,blue:CGFloat(n&255)/255,alpha:1)
}
enum C {
    static let base=rgb(0x16181d), well=rgb(0x0c0d10), panel=rgb(0x1d2026), soft=rgb(0x262a31)
    static let text=rgb(0xeff1f6), dim=rgb(0xa6afbe), ink=rgb(0xc9d0dc), line=rgb(0x323640), mint=rgb(0x86e3cf), dark=rgb(0x102d29)
}
func boxAt(_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat)->NSRect {NSRect(x:x,y:y,width:max(0,w),height:max(0,h))}
func fill(_ box:NSRect,_ c:NSColor,_ r:CGFloat=0) {
    c.setFill()
    NSBezierPath(roundedRect:box,xRadius:r,yRadius:r).fill()
}
func font(_ size:CGFloat,_ weight:NSFont.Weight = .regular)->NSFont {NSFont.systemFont(ofSize:size,weight:weight)}
func mono(_ size:CGFloat)->NSFont {NSFont.monospacedDigitSystemFont(ofSize:size,weight:.medium)}
func text(_ s:String,_ box:NSRect,_ face:NSFont,_ color:NSColor,_ align:NSTextAlignment = .left,_ wrap:Bool=false) {
    let paragraph=NSMutableParagraphStyle()
    paragraph.alignment=align
    paragraph.lineBreakMode=wrap ? .byWordWrapping:.byTruncatingTail
    let attrs:[NSAttributedString.Key:Any]=[.font:face,.foregroundColor:color,.paragraphStyle:paragraph]
    let h=ceil(face.ascender-face.descender+face.leading)
    let target=wrap ? box:boxAt(box.minX,box.midY-h/2,box.width,h+1)
    (s as NSString).draw(with:target,options:[.usesLineFragmentOrigin,.truncatesLastVisibleLine],attributes:attrs)
}
func fit(_ original:CGSize,in area:CGRect)->CGRect {
    let scale=min(area.width/original.width,area.height/original.height)
    return boxAt(area.midX-original.width*scale/2,area.midY-original.height*scale/2,original.width*scale,original.height*scale)
}

enum Painter {
    // All geometry is in display-oriented source pixels. The view and PDF share this transform.
    static func paint(_ m:Mark,number:Int,size:CGSize,in image:CGRect,unit:CGFloat=1,selected:Bool=false) {
        guard let point=m.xy.first else{return}
        func map(_ pt:CGPoint)->CGPoint {
            CGPoint(x:image.minX+pt.x*image.width/size.width,y:image.minY+pt.y*image.height/size.height)
        }
        let a=map(point), b=map(m.xy.last!), color=m.color.color
        var path=NSBezierPath()
        switch m.tool {
        case .pin:
            let r=11*unit
            let box=boxAt(a.x-r,a.y-r,2*r,2*r)
            let pin=NSBezierPath(ovalIn:box)
            C.base.withAlphaComponent(0.7).setFill();pin.fill()
            color.withAlphaComponent(0.60).setStroke();pin.lineWidth=1.8*unit;pin.stroke()
            if selected {
                NSColor.white.withAlphaComponent(0.6).setStroke()
                NSBezierPath(ovalIn:box.insetBy(dx:-3,dy:-3)).stroke()
            }
            text(String(number),box,font((number>=100 ? 9:12)*unit,.bold),C.text,.center)
            return
        case .ellipse:
            path=NSBezierPath(ovalIn:boxAt(min(a.x,b.x),min(a.y,b.y),abs(a.x-b.x),abs(a.y-b.y)))
        case .arrow:
            path.move(to:a);path.line(to:b)
            let angle=atan2(b.y-a.y,b.x-a.x)
            let len=min(14*unit,hypot(b.x-a.x,b.y-a.y)*0.55)
            for x in [angle+0.48,angle-0.48] {
                path.move(to:b);path.line(to:CGPoint(x:b.x-cos(x)*len,y:b.y-sin(x)*len))
            }
        case .brush:
            if m.xy.count==1 {
                color.setFill()
                NSBezierPath(ovalIn:boxAt(a.x-1.6*unit,a.y-1.6*unit,3.2*unit,3.2*unit)).fill()
                return
            }
            path.move(to:a)
            for p in m.xy.dropFirst(){path.line(to:map(p))}
        case .note:return
        }
        color.setStroke();path.lineWidth=2.7*unit;path.lineCapStyle = .round;path.lineJoinStyle = .round;path.stroke()
    }
}

final class PDFReport {
    static let page=boxAt(0,0,1100,790)
    static func render(_ media:Media, _ snapshot:Notes, to destination:URL)throws {
        try media.session.validate()
        let buffer=NSMutableData()
        var box=page
        guard let consumer=CGDataConsumer(data:buffer), let ctx=CGContext(consumer:consumer,mediaBox:&box,nil) else {throw Problem("Cannot create PDF.")}
        let generator=media.asset.map{AVAssetImageGenerator(asset:$0)}
        generator?.appliesPreferredTrackTransform=true
        generator?.requestedTimeToleranceBefore = .zero
        generator?.requestedTimeToleranceAfter = .zero
        let frames=snapshot.frames.isEmpty ? [snapshot.frame]:snapshot.frames
        var pageNumber=0
        for index in frames {
            try autoreleasepool {
                let image:NSImage
                if let generator {
                    let cg=try generator.copyCGImage(at:media.times[index],actualTime:nil)
                    image=NSImage(cgImage:cg,size:media.size)
                } else if let still=media.image {image=still}
                else {throw Problem("No image for this frame.")}
                let items=snapshot.marks.enumerated().filter{$0.element.frame==index}
                var rows=[(String,NSColor,String)]()
                if !snapshot.comment.isEmpty && index==frames.first {rows.append((media.isVideo ? "Clip note":"Image note",C.mint,snapshot.comment))}
                for (n,item) in items {
                    rows.append(("#\(n+1)   "+item.tool.rawValue.capitalized,item.color.color,item.text.isEmpty ? "—":item.text))
                }
                var start=0
                repeat {
                    ctx.beginPDFPage(nil);ctx.saveGState()
                    ctx.translateBy(x:0,y:page.height);ctx.scaleBy(x:1,y:-1)
                    NSGraphicsContext.saveGraphicsState()
                    NSGraphicsContext.current=NSGraphicsContext(cgContext:ctx,flipped:true)
                    pageNumber+=1
                    fill(page,C.base)
                    text("MEDIA REVIEW",boxAt(32,14,140,28),font(13,.bold),C.mint)
                    text(media.session.url.lastPathComponent,boxAt(174,14,584,28),font(16,.semibold),C.text)
                    text(media.isVideo ? "Frame \(index+1) / \(media.count)    ·    "+media.clock(index) : media.info,boxAt(760,14,308,28),mono(14),C.ink,.right)
                    let card=boxAt(32,54,1036,486)
                    fill(card,C.well,7)
                    let area=fit(media.size,in:card)
                    image.draw(in:area,from:.zero,operation:.sourceOver,fraction:1,respectFlipped:true,hints:[.interpolation:NSImageInterpolation.high.rawValue])
                    NSGraphicsContext.saveGraphicsState()
                    NSBezierPath(rect:area).addClip()
                    for (n,m) in items{Painter.paint(m,number:n+1,size:media.size,in:area)}
                    NSGraphicsContext.restoreGraphicsState()
                    var y:CGFloat=554
                    while start<rows.count {
                        let (name,color,body)=rows[start]
                        let paragraph=NSMutableParagraphStyle();paragraph.lineBreakMode = .byWordWrapping
                        let attr:[NSAttributedString.Key:Any]=[.font:font(14),.paragraphStyle:paragraph]
                        let ns=body as NSString
                        func height(_ s:NSString)->CGFloat {
                            max(19,ceil(s.boundingRect(with:CGSize(width:870,height:10000),options:.usesLineFragmentOrigin,attributes:attr).height)+3)
                        }
                        var len=ns.length
                        var h=height(ns)
                        if y+h>744 && y>554 {break}
                        while y+h>744 && len>1 {
                            len=max(1,len*9/10)
                            if len<ns.length {len=max(1,ns.rangeOfComposedCharacterSequence(at:len).location)}
                            h=height(ns.substring(to:len) as NSString)
                        }
                        text(name,boxAt(34,y,140,18),font(13,.semibold),color)
                        text(ns.substring(to:len),boxAt(187,y,870,h),font(14),C.text,.left,true)
                        y+=h+10
                        if len<ns.length {rows[start]=(name,color,ns.substring(from:len)); break}
                        start+=1
                    }
                    fill(boxAt(32,751,1036,1),C.line)
                    text(media.info,boxAt(32,755,770,26),font(12),C.dim)
                    text("Page \(pageNumber)",boxAt(920,755,148,26),mono(12),C.dim,.right)
                    NSGraphicsContext.restoreGraphicsState()
                    ctx.restoreGState();ctx.endPDFPage()
                } while start<rows.count
            }
        }
        ctx.closePDF()
        try media.session.validate()
        try (buffer as Data).write(to:destination,options:.withoutOverwriting)
    }
}

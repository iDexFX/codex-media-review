import AppKit
let dir=URL(fileURLWithPath:CommandLine.arguments[1])
for edge in [16,32,128,256,512] {
    for mult in [1,2]{
        let px=edge*mult
        let image=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:px,pixelsHigh:px,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:image)
        NSGraphicsContext.current!.cgContext.scaleBy(x:CGFloat(px)/1024,y:CGFloat(px)/1024)
        let tile=NSBezierPath(roundedRect:NSRect(x:100,y:100,width:824,height:824),xRadius:192,yRadius:192)
        NSGradient(starting:NSColor(srgbRed:0.21,green:0.24,blue:0.31,alpha:1),ending:NSColor(srgbRed:0.05,green:0.065,blue:0.085,alpha:1))!.draw(in:tile,angle:-75)
        NSColor.white.withAlphaComponent(0.20).setStroke();tile.lineWidth=7;tile.stroke()
        let mint=NSColor(srgbRed:0.48,green:0.93,blue:0.81,alpha:1)
        let p=NSBezierPath()
        p.move(to:NSPoint(x:424,y:304));p.line(to:NSPoint(x:310,y:216));p.line(to:NSPoint(x:310,y:306))
        p.curve(to:NSPoint(x:231,y:410),controlPoint1:NSPoint(x:255,y:311),controlPoint2:NSPoint(x:231,y:346))
        p.line(to:NSPoint(x:231,y:642));p.curve(to:NSPoint(x:337,y:745),controlPoint1:NSPoint(x:231,y:709),controlPoint2:NSPoint(x:270,y:745))
        p.line(to:NSPoint(x:687,y:745));p.curve(to:NSPoint(x:793,y:642),controlPoint1:NSPoint(x:758,y:745),controlPoint2:NSPoint(x:793,y:701))
        p.line(to:NSPoint(x:793,y:410));p.curve(to:NSPoint(x:687,y:304),controlPoint1:NSPoint(x:793,y:345),controlPoint2:NSPoint(x:754,y:304))
        p.close();p.lineWidth=50;p.lineJoinStyle = .round;mint.setStroke();p.stroke()
        let play=NSBezierPath();play.move(to:NSPoint(x:451,y:623));play.line(to:NSPoint(x:623,y:527));play.line(to:NSPoint(x:451,y:427));play.close()
        play.lineJoinStyle = .round;play.lineWidth=36;mint.setFill();play.fill();play.stroke()
        NSGraphicsContext.restoreGraphicsState()
        let name="icon_\(edge)x\(edge)"+(mult==2 ? "@2x":"")+".png"
        try image.representation(using:.png,properties:[:])!.write(to:dir.appendingPathComponent(name))
    }
}

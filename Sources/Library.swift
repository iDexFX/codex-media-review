import AppKit
import AVFoundation
import CryptoKit
import ImageIO

struct Problem: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

let storeURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/iDexFX Media Review", isDirectory: true)
func directory(_ url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions:0o700])
}
func json<T: Encodable>(_ value:T) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return try encoder.encode(value)
}
func fileStamp(_ file:URL) throws -> String {
    let a = try FileManager.default.attributesOfItem(atPath:file.path)
    guard a[.type] as? FileAttributeType == .typeRegular, let date = a[.modificationDate] as? Date,
          let size = a[.size] as? NSNumber, let ino = a[.systemFileNumber] as? NSNumber,
          size.intValue > 0 else { throw Problem("Choose a nonempty local file.") }
    return "\(ino)-\(size)-\(date.timeIntervalSince1970.bitPattern)"
}
let movies = ["mov","mp4","m4v"]
let stills = ["png","jpg","jpeg","tif","tiff","heic","webp","bmp","exr"]
func supported(_ url:URL) -> Bool { (movies+stills).contains(url.pathExtension.lowercased()) }

struct Session: Codable {
    let file:String
    let stamp:String
    let thread:String?
    let title:String
    let id:UUID
    var url:URL { URL(fileURLWithPath:file) }
    var key:String {
        let input = [thread ?? "local",file,stamp].joined(separator:"\u{0}")
        return SHA256.hash(data:Data(input.utf8)).map{ String(format:"%02x",$0) }.joined()
    }
    var link:String { "idexreview-mac://open/"+id.uuidString }
    var record:URL { storeURL.appendingPathComponent("Sessions/"+id.uuidString+".json") }
    var shortcut:URL { FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".codex/media-review-links/"+id.uuidString+".idexreview") }
    init(file:URL,thread:String?=nil,title:String="Local review") throws {
        let path=file.standardizedFileURL.resolvingSymlinksInPath()
        guard path.isFileURL, supported(path), FileManager.default.isReadableFile(atPath:path.path) else { throw Problem("This file is unavailable or unsupported.") }
        if let thread, UUID(uuidString:thread)==nil { throw Problem("Invalid conversation ID.") }
        self.file=path.path
        self.stamp=try fileStamp(path)
        self.thread=thread
        self.title=String(title.prefix(96))
        id=UUID()
    }
    func validate() throws {
        guard file.hasPrefix("/"),supported(url),try fileStamp(url)==stamp else {
            throw Problem("The original changed. Open the new revision separately.")
        }
    }
    func createLink() throws {
        try directory(record.deletingLastPathComponent())
        try directory(shortcut.deletingLastPathComponent())
        try json(self).write(to:record,options:.withoutOverwriting)
        try Data(link.utf8).write(to:shortcut,options:.withoutOverwriting)
    }
    static func resolve(_ url:URL) throws -> Session {
        let bad=Problem("This review link is invalid or has expired.")
        let token=url.isFileURL ? url.deletingPathExtension().lastPathComponent : url.lastPathComponent
        guard let id=UUID(uuidString:token) else { throw bad }
        let record=storeURL.appendingPathComponent("Sessions/"+id.uuidString+".json")
        let s=try JSONDecoder().decode(Session.self,from:Data(contentsOf:record))
        guard s.id==id, s.thread.flatMap(UUID.init(uuidString:)) != nil else {throw bad}
        if url.isFileURL {
            guard url.standardizedFileURL.path==s.shortcut.path else {throw bad}
        } else {
            guard url.absoluteString.lowercased()==s.link.lowercased() else {throw bad}
        }
        try s.validate()
        return s
    }
    static func cliLink() throws {
        let args=Array(CommandLine.arguments.dropFirst(2))
        guard let file=args.first,file.hasPrefix("/"),
              let thread=ProcessInfo.processInfo.environment["CODEX_THREAD_ID"] else {throw Problem("Run --link /absolute/path [chat title] inside a Codex thread.")}
        let session=try Session(file:URL(fileURLWithPath:file),thread:thread,title:args.count>1 ? args[1] : "Codex · "+String(thread.suffix(8)))
        try session.createLink()
        print(session.link)
        print(session.shortcut.path)
    }
}

enum Tool:String,Codable,CaseIterable {
    case brush,arrow,ellipse,pin,note
    var symbol:String {
        switch self {case .brush:return "pencil";case .arrow:return "arrow.up.right";case .ellipse:return "circle";case .pin:return "mappin";case .note:return "text.bubble"}
    }
}
enum Ink:String,Codable,CaseIterable {
    case red,yellow,green,blue
    var color:NSColor {
        switch self {case .red:return rgb(0xff646b);case .yellow:return rgb(0xffc655);case .green:return rgb(0x4bd694);case .blue:return rgb(0x61a7ff)}
    }
}
struct Mark:Codable,Equatable,Identifiable {
    var id=UUID()
    var frame:Int
    var tool:Tool
    var color:Ink
    var xy:[CGPoint]
    var text=""
}
struct Notes:Codable,Equatable {
    var marks=[Mark]()
    var comment=""
    var frame=0
    var frames:[Int] { Array(Set(marks.map(\.frame))).sorted() }
    var hasContent:Bool { !marks.isEmpty || !comment.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty }
    func jump(_ direction:Int)->Int? {
        let keys=frames
        return direction>0 ? (keys.first{$0>frame} ?? keys.first) : (keys.last{$0<frame} ?? keys.last)
    }
    func save(to file:URL)throws {
        try directory(file.deletingLastPathComponent())
        try json(self).write(to:file,options:.atomic)
    }
    static func restore(_ file:URL, count:Int) throws -> Notes {
        guard FileManager.default.fileExists(atPath:file.path) else{return Notes()}
        let result=try JSONDecoder().decode(Notes.self,from:Data(contentsOf:file))
        guard (0..<count).contains(result.frame),Set(result.marks.map(\.id)).count==result.marks.count,
              result.marks.allSatisfy({ (0..<count).contains($0.frame) && ($0.tool == .note || !$0.xy.isEmpty) }) else {throw Problem("Saved review does not match the source.")}
        return result
    }
}

struct Media {
    let session:Session
    let size:CGSize
    let times:[CMTime]
    let duration:Double
    let asset:AVURLAsset?
    let image:NSImage?
    let audio:Bool
    let fps:Double
    var isVideo:Bool {asset != nil}
    var count:Int {times.count}
    var info:String {
        let rate=abs(fps.rounded()-fps)<0.0001 ? String(Int(fps.rounded())) : String(format:"%.3f",fps)
        return "\(Int(size.width)) × \(Int(size.height))"+(isVideo ? "   ·   "+rate+" fps" : "")
    }
    var notesURL:URL { storeURL.appendingPathComponent("Notes/"+session.key+".json") }
    func frame(at seconds:Double)->Int {
        guard seconds.isFinite else{return 0}
        var l=0,r=count
        while l<r {
            let m=(l+r)/2
            if times[m].seconds <= seconds+0.000001 { l=m+1 } else {r=m}
        }
        return max(0,l-1)
    }
    func clock(_ index:Int)->String {
        let ms=Int((times[index].seconds*1000).rounded())
        return String(format:"%02d:%02d.%03d",ms/60000,ms/1000%60,ms%1000)
    }
    // Read presentation timestamps without decoding video frames or building a proxy.
    init(_ session:Session)throws {
        self.session=session
        try session.validate()
        let url=session.url
        if stills.contains(url.pathExtension.lowercased()) {
            guard let src=CGImageSourceCreateWithURL(url as CFURL,nil),
                  let props=CGImageSourceCopyPropertiesAtIndex(src,0,nil) as? [CFString:Any],
                  let width=props[kCGImagePropertyPixelWidth] as? Int,let height=props[kCGImagePropertyPixelHeight] as? Int,
                  let original=NSImage(contentsOf:url), original.isValid else {throw Problem("Unable to read this image.")}
            let rotated=(props[kCGImagePropertyOrientation] as? Int ?? 1)>=5
            size=CGSize(width:rotated ? height:width,height:rotated ? width:height)
            original.size=size
            image=original;asset=nil;times=[.zero];duration=0;fps=0;audio=false
        } else {
            let source=AVURLAsset(url:url,options:[AVURLAssetPreferPreciseDurationAndTimingKey:true])
            guard let track=source.tracks(withMediaType:.video).first else {throw Problem("No readable video track.")}
            let rect=CGRect(origin:.zero,size:track.naturalSize).applying(track.preferredTransform).standardized
            guard rect.width>0, rect.height>0, source.isPlayable else {throw Problem("This video cannot be played by AVFoundation.")}
            size=CGSize(width:rect.width.rounded(),height:rect.height.rounded())
            audio = !source.tracks(withMediaType:.audio).isEmpty
            asset=source;image=nil
            let reader=try AVAssetReader(asset:source)
            let out=AVAssetReaderTrackOutput(track:track,outputSettings:nil)
            out.alwaysCopiesSampleData=false
            guard reader.canAdd(out) else { throw Problem("Cannot index the video track.") }
            reader.add(out)
            guard reader.startReading() else { throw reader.error ?? Problem("Cannot read video samples.") }
            var frames=[CMTime]()
            while let sample=out.copyNextSampleBuffer() {
                // AVAssetReader can include zero-sample boundary buffers at both ends.
                let t=sample.outputPresentationTimeStamp
                if sample.numSamples > 0 && t.isNumeric && t.seconds>=0 && !sample.markedDoNotDisplay {frames.append(t)}
            }
            guard reader.status == .completed, !frames.isEmpty else {throw reader.error ?? Problem("No displayable frames.")}
            times=frames.sorted(by:{$0<$1})
            let end=source.duration.seconds
            duration=end.isFinite && end>0 ? end : times.last!.seconds+1/24
            fps=track.nominalFrameRate>0 ? Double(track.nominalFrameRate) : Double(times.count)/duration
        }
        try session.validate()
    }
}
extension CMSampleBuffer {
    var markedDoNotDisplay:Bool {
        guard let entries=CMSampleBufferGetSampleAttachmentsArray(self,createIfNecessary:false) as? [[String:Any]],
              let entry=entries.first else{return false}
        return entry[kCMSampleAttachmentKey_DoNotDisplay as String] as? Bool == true
    }
}

enum Delivery {
    static func payload(_ media:Media,_ notes:Notes,
                        snapshots:URL=storeURL.appendingPathComponent("Snapshots",isDirectory:true))throws -> String {
        try media.session.validate()
        guard notes.hasContent else {throw Problem("Add a comment or a mark first.")}
        guard media.times.indices.contains(notes.frame),notes.marks.allSatisfy({media.times.indices.contains($0.frame)}) else {
            throw Problem("This feedback points outside the current file.")
        }
        let filename=media.session.url.lastPathComponent
        let width=Int(media.size.width),height=Int(media.size.height)
        let names:[Tool:String]=[.brush:"кисть",.arrow:"стрелка",.ellipse:"эллипс",.pin:"метка",.note:"комментарий"]
        let colors:[Ink:String]=[.red:"красный",.green:"зелёный",.blue:"синий",.yellow:"жёлтый"]
        func position(_ i:Int)->String {
            media.isVideo ? "Кадр \(i+1) · \(media.clock(i))" : ""
        }
        func point(_ p:CGPoint)->String {"(\(Int(p.x.rounded())), \(Int(p.y.rounded())))"}
        func geometry(_ m:Mark)->String {
            guard let a=m.xy.first,let b=m.xy.last else{return ""}
            switch m.tool {
            case .arrow:return " \(point(a)) → \(point(b))"
            case .ellipse:return " \(point(a)) – \(point(b))"
            case .brush:
                var low=a,high=a
                for p in m.xy.dropFirst(){
                    low.x=min(low.x,p.x);low.y=min(low.y,p.y)
                    high.x=max(high.x,p.x);high.y=max(high.y,p.y)
                }
                return " в области \(point(low)) – \(point(high))"
            case .pin:return " "+point(a)
            case .note:return ""
            }
        }
        func quoted(_ text:String)throws -> String {String(decoding:try json(text),as:UTF8.self)}
        let header="Media Review · \(try quoted(filename)) · \(width) × \(height)"
        let safety="Пометки для обсуждения. Изменения требуют отдельного согласования."
        var lines=[header]
        if !notes.comment.isEmpty || notes.marks.isEmpty {
            lines.append((media.isVideo ? "Весь ролик · " : "Всё изображение · ")+(try quoted(notes.comment)))
        }
        for (i,m) in notes.marks.enumerated() {
            var description=names[m.tool] ?? m.tool.rawValue
            if m.tool != .note {
                description+=" · "+(colors[m.color] ?? m.color.rawValue)+geometry(m)
            }
            lines.append(["#\(i+1)",position(m.frame),m.text.isEmpty ? "" : try quoted(m.text),description].filter{!$0.isEmpty}.joined(separator:" · "))
        }
        if notes.marks.contains(where:{!$0.xy.isEmpty}) {lines.append("Координаты в пикселях от левого верхнего угла.")}
        let large=lines.joined(separator:"\n").utf8.count>12000
        if large || notes.marks.contains(where:{$0.tool == .brush}) {
            let marks:[[String:Any]]=notes.marks.enumerated().map { index,m in
                ["number":index+1,"frame":m.frame+1,"seconds":media.times[m.frame].seconds,"tool":m.tool.rawValue,
                 "color":m.color.rawValue,"xy":m.xy.map{[$0.x,$0.y]},"text":m.text]
            }
            let packet:[String:Any]=["file":filename,"width":width,"height":height,"comment":notes.comment,"marks":marks,"currentFrame":notes.frame+1,"seconds":media.times[notes.frame].seconds]
            let file=snapshots.appendingPathComponent(UUID().uuidString+".json")
            try directory(snapshots)
            try JSONSerialization.data(withJSONObject:packet,options:[.sortedKeys,.withoutEscapingSlashes]).write(to:file,options:.withoutOverwriting)
            if large {lines=[header,"Пометок — \(marks.count). Прочитай полный отчёт из локального файла."]}
            lines.append("Полные данные · \(file.path)")
        }
        lines.append(safety)
        return lines.joined(separator:"\n")
    }
    static func queue(_ session:Session, message:String)throws {
        guard let id=session.thread,UUID(uuidString:id) != nil else {throw Problem("Open a review link from a conversation to send feedback.")}
        try session.validate()
        let paths=["/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex","/Applications/Codex.app/Contents/Resources/codex","/opt/homebrew/bin/codex","/usr/local/bin/codex"]
        guard let cli=paths.first(where:FileManager.default.isExecutableFile(atPath:)) else {throw Problem("Codex CLI was not found.")}
        let p=Process()
        p.executableURL=URL(fileURLWithPath:cli)
        p.arguments=["queue","--thread",id,"--message",message,"--resume"]
        p.standardInput=FileHandle.nullDevice;p.standardOutput=FileHandle.nullDevice;p.standardError=FileHandle.nullDevice
        try p.run()
        p.waitUntilExit()
        guard p.terminationStatus==0 else {throw Problem("Could not queue feedback. Check the original chat.")}
    }
    static func focus(_ session:Session)->Bool {
        guard let thread=session.thread,let url=URL(string:"codex://threads/"+thread) else{return false}
        return NSWorkspace.shared.open(url)
    }
}

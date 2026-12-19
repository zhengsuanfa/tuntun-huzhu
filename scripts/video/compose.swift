// 把录屏帧（JPEG + 时间戳）和分句配音合成一个 MP4（H.264 + AAC）。只用 macOS 自带的 AVFoundation，不需要 ffmpeg。
//   编译：swiftc -O scripts/video/compose.swift -o <输出目录>/compose
//   合成：compose job.json
//         job.json = { width, height, fps, end, frames:[{file,t}], audio:[{file,t}], tmp, out }   （t 都是从 0 起的秒数）
//   检查：compose --probe out.mp4                 打印时长、画面尺寸、音轨
//         compose --thumbs out.mp4 dir 1,30,90    按秒抽帧存 PNG，用来逐段核对成片
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

struct FrameItem: Decodable { let file: String; let t: Double }
struct AudioItem: Decodable { let file: String; let t: Double }
struct Job: Decodable {
  let width: Int; let height: Int; let fps: Int32; let end: Double
  let frames: [FrameItem]; let audio: [AudioItem]; let tmp: String; let out: String
}

func fail(_ msg: String) -> Never { FileHandle.standardError.write((msg + "\n").data(using: .utf8)!); exit(1) }
func wait(_ body: (@escaping () -> Void) -> Void) { let s = DispatchSemaphore(value: 0); body { s.signal() }; s.wait() }

func loadImage(_ path: String) -> CGImage? {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
  return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

// 第 1 步：帧 → 只有画面的 .mov（可变帧率按时间戳摆放，同一帧槽只留最后一帧）
func encodeVideo(_ job: Job) {
  let url = URL(fileURLWithPath: job.tmp)
  try? FileManager.default.removeItem(at: url)
  guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mov) else { fail("无法创建视频文件") }
  let settings: [String: Any] = [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: job.width, AVVideoHeightKey: job.height,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 12_000_000, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel, AVVideoMaxKeyFrameIntervalKey: Int(job.fps) * 2]
  ]
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
  input.expectsMediaDataInRealTime = false
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
    kCVPixelBufferWidthKey as String: job.width, kCVPixelBufferHeightKey as String: job.height,
    kCVPixelBufferCGImageCompatibilityKey as String: true, kCVPixelBufferCGBitmapContextCompatibilityKey as String: true
  ])
  writer.add(input)
  guard writer.startWriting() else { fail("开始写视频失败：\(writer.error?.localizedDescription ?? "")") }
  writer.startSession(atSourceTime: .zero)

  var slots: [(Int64, String)] = []
  for f in job.frames.sorted(by: { $0.t < $1.t }) {
    let slot = Int64((max(0, f.t) * Double(job.fps)).rounded(.down))
    if let last = slots.last, last.0 == slot { slots[slots.count - 1] = (slot, f.file) } else { slots.append((slot, f.file)) }
  }
  if slots.isEmpty { fail("没有录到任何画面") }
  if slots[0].0 != 0 { slots.insert((0, slots[0].1), at: 0) }
  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  let endSlot = max(slots.last!.0 + 1, Int64((job.end * Double(job.fps)).rounded(.up)))
  // 恒定帧率：每个帧槽都写一帧，画面没变的槽沿用上一张（播放器和上传平台对可变帧率支持不一）
  var n = 0, k = 0
  var img: CGImage? = nil
  for slot in Int64(0)..<endSlot {
    while k < slots.count && slots[k].0 <= slot { if let i = loadImage(slots[k].1) { img = i }; k += 1 }
    guard let image = img else { continue }
    while !input.isReadyForMoreMediaData { usleep(1000) }
    guard let pool = adaptor.pixelBufferPool else { fail("像素缓冲池不可用") }
    var pb: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
    guard let buf = pb else { fail("无法分配像素缓冲") }
    CVPixelBufferLockBaseAddress(buf, [])
    let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buf), width: job.width, height: job.height, bitsPerComponent: 8,
                        bytesPerRow: CVPixelBufferGetBytesPerRow(buf), space: space,
                        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: job.width, height: job.height))
    CVPixelBufferUnlockBaseAddress(buf, [])
    if !adaptor.append(buf, withPresentationTime: CMTime(value: slot, timescale: job.fps)) { fail("写入第 \(slot) 帧失败：\(writer.error?.localizedDescription ?? "")") }
    n += 1
  }
  input.markAsFinished()
  writer.endSession(atSourceTime: CMTime(value: endSlot, timescale: job.fps))
  wait { done in writer.finishWriting { done() } }
  if writer.status != .completed { fail("视频编码失败：\(writer.error?.localizedDescription ?? "")") }
  print("画面：\(n) 帧（录到 \(job.frames.count) 帧、\(slots.count) 个不同画面），时长 \(String(format: "%.1f", Double(endSlot) / Double(job.fps))) 秒")
}

// 第 2 步：画面 + 分句配音（按开始时间依次摆放）→ MP4
func mux(_ job: Job) {
  let comp = AVMutableComposition()
  let vAsset = AVURLAsset(url: URL(fileURLWithPath: job.tmp))
  guard let vSrc = vAsset.tracks(withMediaType: .video).first,
        let vTrack = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { fail("读不到画面轨") }
  let total = vAsset.duration
  try! vTrack.insertTimeRange(CMTimeRange(start: .zero, duration: total), of: vSrc, at: .zero)
  guard let aTrack = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { fail("无法创建音轨") }
  var cursor = CMTime.zero
  var placed = 0
  for a in job.audio.sorted(by: { $0.t < $1.t }) {
    let asset = AVURLAsset(url: URL(fileURLWithPath: a.file))
    guard let src = asset.tracks(withMediaType: .audio).first else { fail("读不到配音：\(a.file)") }
    var at = CMTime(seconds: a.t, preferredTimescale: 48000)
    if at < cursor { at = cursor } // 万一重叠，顺延，不让两句叠在一起
    if at > cursor { aTrack.insertEmptyTimeRange(CMTimeRange(start: cursor, duration: at - cursor)) }
    var dur = asset.duration
    if at + dur > total { dur = total - at }
    if dur <= .zero { continue }
    try! aTrack.insertTimeRange(CMTimeRange(start: .zero, duration: dur), of: src, at: at)
    cursor = at + dur
    placed += 1
  }
  let outURL = URL(fileURLWithPath: job.out)
  try? FileManager.default.removeItem(at: outURL)
  guard let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality) else { fail("无法创建导出任务") }
  ex.outputURL = outURL
  ex.outputFileType = .mp4
  ex.shouldOptimizeForNetworkUse = true
  wait { done in ex.exportAsynchronously { done() } }
  if ex.status != .completed { fail("导出失败：\(ex.error?.localizedDescription ?? "未知错误")") }
  print("配音：\(placed) 句；输出 \(job.out)")
}

func fileBytes(_ path: String) -> Int { ((try? FileManager.default.attributesOfItem(atPath: path))?[.size] as? Int) ?? 0 }

func probe(_ path: String) {
  let asset = AVURLAsset(url: URL(fileURLWithPath: path))
  let v = asset.tracks(withMediaType: .video).first
  let a = asset.tracks(withMediaType: .audio).first
  let size = v.map { $0.naturalSize } ?? .zero
  print(String(format: "时长 %.1f 秒 · 画面 %dx%d · 帧率 %.1f · 音轨 %@ · 文件 %.1f MB", asset.duration.seconds, Int(size.width), Int(size.height),
               v?.nominalFrameRate ?? 0, a == nil ? "无" : "有（\(String(format: "%.1f", a!.timeRange.duration.seconds)) 秒）",
               Double(fileBytes(path)) / 1_048_576))
}

func thumbs(_ path: String, _ dir: String, _ times: [Double]) {
  let gen = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: path)))
  gen.requestedTimeToleranceBefore = .zero; gen.requestedTimeToleranceAfter = .zero
  try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
  for t in times {
    guard let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) else { print("第 \(t) 秒抽帧失败"); continue }
    let out = URL(fileURLWithPath: dir).appendingPathComponent(String(format: "t%06.1f.png", t))
    guard let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil) else { continue }
    CGImageDestinationAddImage(dest, img, nil); CGImageDestinationFinalize(dest)
    print(out.path)
  }
}

let args = CommandLine.arguments
if args.count >= 3 && args[1] == "--probe" { probe(args[2]); exit(0) }
if args.count >= 5 && args[1] == "--thumbs" { thumbs(args[2], args[3], args[4].split(separator: ",").compactMap { Double($0) }); exit(0) }
guard args.count >= 2, let data = FileManager.default.contents(atPath: args[1]), let job = try? JSONDecoder().decode(Job.self, from: data) else { fail("用法：compose job.json | --probe out.mp4 | --thumbs out.mp4 dir 1,2,3") }
encodeVideo(job)
mux(job)

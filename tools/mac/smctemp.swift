// smctemp: reads processor and graphics temperature and the fan speed from the Mac's System Management Controller (SMC)
// and prints them as one line of JSON: {"cpu":56.3,"gpu":51.0,"fan":1802}; a value the Mac does not have is null.
// For the "System" page (tags/sysinfo.js runs it). Intel Macs; reads only, needs no administrator rights.
// Built on the Mac by tools/mac/make-app.sh with swiftc.
import Foundation
import IOKit

typealias SMCBytes = (UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8,
                      UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8, UInt8)

// the layout of the SMC's C structure (SMCKeyData_t, 80 bytes); padding keeps Swift's fields at the C offsets
struct SMCVers { var major: UInt8 = 0; var minor: UInt8 = 0; var build: UInt8 = 0; var reserved: UInt8 = 0; var release: UInt16 = 0 }
struct SMCPLimit { var version: UInt16 = 0; var length: UInt16 = 0; var cpuPLimit: UInt32 = 0; var gpuPLimit: UInt32 = 0; var memPLimit: UInt32 = 0 }
struct SMCKeyInfo { var dataSize: UInt32 = 0; var dataType: UInt32 = 0; var dataAttributes: UInt8 = 0 }
struct SMCKeyData {
    var key: UInt32 = 0
    var vers = SMCVers()
    var pLimitData = SMCPLimit()
    var keyInfo = SMCKeyInfo()
    var padding: UInt16 = 0
    var result: UInt8 = 0
    var status: UInt8 = 0
    var data8: UInt8 = 0
    var data32: UInt32 = 0
    var bytes: SMCBytes = (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
}

let kernelIndexSMC: UInt32 = 2, cmdReadBytes: UInt8 = 5, cmdReadKeyInfo: UInt8 = 9

func fourCC(_ s: String) -> UInt32 { return s.utf8.reduce(0) { ($0 << 8) | UInt32($1) } }

func call(_ conn: io_connect_t, _ input: inout SMCKeyData) -> SMCKeyData? {
    var output = SMCKeyData()
    var outSize = MemoryLayout<SMCKeyData>.stride
    let r = IOConnectCallStructMethod(conn, kernelIndexSMC, &input, MemoryLayout<SMCKeyData>.stride, &output, &outSize)
    return r == kIOReturnSuccess && output.result == 0 ? output : nil
}

// one key -> its value as a number (sp78: temperatures, fpe2 / flt: fan speeds), nil if missing
func read(_ conn: io_connect_t, _ key: String) -> Double? {
    var input = SMCKeyData()
    input.key = fourCC(key)
    input.data8 = cmdReadKeyInfo
    guard let info = call(conn, &input) else { return nil }
    input.keyInfo.dataSize = info.keyInfo.dataSize
    input.data8 = cmdReadBytes
    guard let out = call(conn, &input) else { return nil }
    let b = out.bytes, type = info.keyInfo.dataType
    if type == fourCC("sp78") { return Double(Int16(bitPattern: UInt16(b.0) << 8 | UInt16(b.1))) / 256 }
    if type == fourCC("fpe2") { return Double(UInt16(b.0) << 6 | UInt16(b.1) >> 2) }
    if type == fourCC("flt ") {
        let bits = UInt32(b.0) | UInt32(b.1) << 8 | UInt32(b.2) << 16 | UInt32(b.3) << 24
        return Double(Float(bitPattern: bits))
    }
    return nil
}

// the first key with a plausible value (Macs name their sensors differently)
func first(_ conn: io_connect_t, _ keys: [String], _ lo: Double, _ hi: Double) -> Double? {
    for k in keys { if let v = read(conn, k), v > lo, v < hi { return v } }
    return nil
}

func num(_ v: Double?, _ digits: Double) -> String {
    guard let v = v else { return "null" }
    return String(Double((v * digits).rounded()) / digits)
}

let service = IOServiceGetMatchingService(0, IOServiceMatching("AppleSMC"))
var conn: io_connect_t = 0
if service == 0 || IOServiceOpen(service, mach_task_self_, 0, &conn) != kIOReturnSuccess {
    print("{\"cpu\":null,\"gpu\":null,\"fan\":null}")
    exit(1)
}
IOObjectRelease(service)
let cpu = first(conn, ["TC0D", "TC0P", "TC0H", "TC0E", "TC0F", "TCXC"], 5, 130)
let gpu = first(conn, ["TG0D", "TG0P", "TG0H", "TCGC"], 5, 130)
let fan = first(conn, ["F0Ac"], 0, 10000)
IOServiceClose(conn)
print("{\"cpu\":\(num(cpu, 10)),\"gpu\":\(num(gpu, 10)),\"fan\":\(fan == nil ? "null" : String(Int(fan!.rounded())))}")

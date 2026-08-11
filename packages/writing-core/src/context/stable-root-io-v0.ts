/**
 * Private, native stable-root I/O.
 *
 * This module deliberately is not re-exported.  On Windows every operation is
 * rooted in retained, non-reparse directory HANDLEs and opens children with
 * NtCreateFile relative to those handles.  On POSIX the matching implementation
 * uses retained O_NOFOLLOW directory descriptors and *at(2) calls.  There is no
 * path-based fallback: failing to load or call the native seam is fatal.
 */

import { parse, relative, resolve, sep } from "node:path";
import { platform } from "node:os";
import { opendirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import koffi, { type KoffiFunc, type TypeObject } from "koffi";

const WINDOWS_INVALID_HANDLE = 0xffffffffffffffffn;
const WINDOWS_OBJ_CASE_INSENSITIVE = 0x40;
const WINDOWS_FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
const WINDOWS_FILE_SHARE_READ = 0x1;
const WINDOWS_FILE_SHARE_WRITE = 0x2;
const WINDOWS_FILE_SHARE_DELETE = 0x4;
const WINDOWS_OPEN_EXISTING = 3;
const WINDOWS_FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
const WINDOWS_FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000;
const WINDOWS_FILE_LIST_DIRECTORY = 0x1;
const WINDOWS_FILE_READ_DATA = 0x1;
const WINDOWS_FILE_WRITE_DATA = 0x2;
const WINDOWS_FILE_ADD_FILE = 0x2;
const WINDOWS_FILE_ADD_SUBDIRECTORY = 0x4;
const WINDOWS_FILE_TRAVERSE = 0x20;
const WINDOWS_FILE_READ_ATTRIBUTES = 0x80;
const WINDOWS_DELETE = 0x00010000;
const WINDOWS_SYNCHRONIZE = 0x00100000;
const WINDOWS_FILE_OPEN = 1;
const WINDOWS_FILE_CREATE = 2;
const WINDOWS_FILE_OPEN_IF = 3;
const WINDOWS_FILE_DIRECTORY_FILE = 0x1;
const WINDOWS_FILE_SYNCHRONOUS_IO_NONALERT = 0x20;
const WINDOWS_FILE_NON_DIRECTORY_FILE = 0x40;
const WINDOWS_FILE_OPEN_REPARSE_POINT = 0x00200000;
const WINDOWS_FILE_ATTRIBUTE_TAG_INFO_CLASS = 9;
const WINDOWS_FILE_ID_INFO_CLASS = 18;
const WINDOWS_FILE_DISPOSITION_INFO_CLASS = 4;
const WINDOWS_FILE_RENAME_INFO_CLASS = 10;
const WINDOWS_FILE_ID_BOTH_DIRECTORY_INFO_CLASS = 10;
const WINDOWS_FILE_ID_BOTH_DIRECTORY_RESTART_INFO_CLASS = 11;
const WINDOWS_ERROR_NO_MORE_FILES = 18;
const WINDOWS_MAX_DWORD_IO_CHUNK = 0x7ffff000;
const STABLE_ROOT_MAX_COMPONENTS_V0 = 64;
const STABLE_ROOT_MAX_COMPONENT_BYTES_V0 = 255;
const STABLE_ROOT_MAX_RELATIVE_BYTES_V0 = 4_096;
const STABLE_ROOT_MAX_RETAINED_DIRECTORIES_V0 = 128;
const STABLE_ROOT_MAX_DIRECTORY_ENTRIES_V0 = 200_000;
const STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0 = 8 * 1024 * 1024;
const STABLE_ROOT_MAX_MUTABLE_BYTES_V0 = 512 * 1024 * 1024;
const STABLE_ROOT_MAX_PUBLICATION_TEMP_ATTEMPTS_V1 = 8;
const STABLE_ROOT_MAX_PUBLICATION_ORPHANS_V1 = 64;

export type StableRootNativeErrorCodeV0 =
  | "CONTEXT_HASH_MISMATCH"
  | "CONTEXT_WORK_LIMIT"
  | "CONTRACT_EDGE_MISMATCH";

export class StableRootNativeErrorV0 extends Error {
  readonly code: StableRootNativeErrorCodeV0;

  constructor(code: StableRootNativeErrorCodeV0, message: string, options?: ErrorOptions) {
    super(`${code}: ${message}`, options);
    this.name = "StableRootNativeErrorV0";
    this.code = code;
  }
}

export interface StableRootFileIdentityV0 {
  readonly volumeSerial: string;
  readonly fileIdHex: string;
}

export interface StableRootIoV0 {
  readonly rootDir: string;
  readonly rootIdentity: StableRootFileIdentityV0;
  assertCurrent(): void;
  pinDirectory(relativeDirectory: string, create: boolean): StableRootFileIdentityV0;
  readFile(relativePath: string, maxBytes: number): Buffer | undefined;
  readFileWithMetadata(relativePath: string, maxBytes: number): StableRootFileReadV0 | undefined;
  listDirectory(relativeDirectory: string, maxEntries: number): readonly StableRootDirectoryEntryV0[];
  fsyncDirectory(relativeDirectory: string): void;
  writeFileExclusive(relativePath: string, bytes: Buffer): "APPLIED" | "EXISTS";
  replaceFile(relativePath: string, bytes: Buffer): void;
  unlinkFile(relativePath: string): "REMOVED" | "ABSENT";
  openMutableFile(
    relativePath: string,
    disposition: "OPEN" | "CREATE" | "OPEN_OR_CREATE",
  ): StableRootMutableFileV0 | undefined;
  close(): void;
}

export interface StableRootDirectoryEntryV0 {
  readonly name: string;
  readonly kind: "FILE" | "DIRECTORY" | "OTHER";
}

export interface StableRootFileSnapshotV0 {
  readonly identity: StableRootFileIdentityV0;
  readonly size: number;
  readonly mtimeToken: string;
  readonly ctimeToken: string;
  readonly birthtimeMs?: number;
}

export interface StableRootFileReadV0 extends StableRootFileSnapshotV0 {
  readonly bytes: Buffer;
}

export interface StableRootIoFaultHooksV0 {
  readonly duringPublicationTempWrite?: (relativePath: string) => void;
  readonly duringReplacementTempWrite?: (relativePath: string) => void;
  readonly afterPublicationTempFsync?: (relativePath: string) => void;
  readonly afterPublicationPublishBeforeParentFsync?: (relativePath: string) => void;
}

export interface StableRootMutableFileV0 {
  readonly created: boolean;
  readonly identity: StableRootFileIdentityV0;
  snapshot(): StableRootFileSnapshotV0;
  size(): number;
  readExact(position: number, length: number): Buffer;
  writeAll(position: number, bytes: Buffer): void;
  truncate(length: number): void;
  fsync(): void;
  assertCurrent(): void;
  close(): void;
}

interface WindowsNativeV0 {
  readonly HANDLE: TypeObject;
  readonly UNICODE_STRING: TypeObject;
  readonly OBJECT_ATTRIBUTES: TypeObject;
  readonly IO_STATUS_BLOCK: TypeObject;
  readonly FILE_ATTRIBUTE_TAG_INFO: TypeObject;
  readonly FILE_ID_INFO: TypeObject;
  readonly FILE_BASIC_INFO: TypeObject;
  readonly BY_HANDLE_FILE_INFORMATION: TypeObject;
  readonly CreateFileW: KoffiFunc<(
    path: string,
    desiredAccess: number,
    shareMode: number,
    securityAttributes: null,
    creationDisposition: number,
    flagsAndAttributes: number,
    templateFile: null,
  ) => unknown>;
  readonly CloseHandle: KoffiFunc<(handle: unknown) => boolean>;
  readonly GetFileInformationByHandleEx: KoffiFunc<(
    handle: unknown,
    infoClass: number,
    output: Buffer,
    size: number,
  ) => boolean>;
  readonly GetFileInformationByHandle: KoffiFunc<(handle: unknown, output: object) => boolean>;
  readonly GetFileSizeEx: KoffiFunc<(handle: unknown, output: Array<number | bigint | null>) => boolean>;
  readonly SetFilePointerEx: KoffiFunc<(
    handle: unknown,
    distance: number | bigint,
    newPosition: Array<number | bigint | null> | null,
    moveMethod: number,
  ) => boolean>;
  readonly SetEndOfFile: KoffiFunc<(handle: unknown) => boolean>;
  readonly SetFileInformationByHandle: KoffiFunc<(
    handle: unknown,
    infoClass: number,
    input: Buffer,
    size: number,
  ) => boolean>;
  readonly ReadFile: KoffiFunc<(
    handle: unknown,
    buffer: Buffer,
    bytesToRead: number,
    bytesRead: Array<number | null>,
    overlapped: null,
  ) => boolean>;
  readonly WriteFile: KoffiFunc<(
    handle: unknown,
    buffer: Buffer,
    bytesToWrite: number,
    bytesWritten: Array<number | null>,
    overlapped: null,
  ) => boolean>;
  readonly FlushFileBuffers: KoffiFunc<(handle: unknown) => boolean>;
  readonly GetLastError: KoffiFunc<() => number>;
  readonly NtCreateFile: KoffiFunc<(
    output: Array<unknown>,
    desiredAccess: number,
    objectAttributes: object,
    ioStatus: object,
    allocationSize: null,
    fileAttributes: number,
    shareAccess: number,
    createDisposition: number,
    createOptions: number,
    eaBuffer: null,
    eaLength: number,
  ) => number>;
  readonly NtSetInformationFile: KoffiFunc<(
    handle: unknown,
    ioStatus: object,
    input: Buffer,
    size: number,
    infoClass: number,
  ) => number>;
  readonly RtlNtStatusToDosError: KoffiFunc<(status: number) => number>;
}

let windowsNativeV0: WindowsNativeV0 | undefined;

function loadWindowsNativeV0(): WindowsNativeV0 {
  if (windowsNativeV0 !== undefined) return windowsNativeV0;
  if (platform() !== "win32") {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "Windows native root I/O loaded on a non-Windows host");
  }
  let kernel32;
  let ntdll;
  try {
    kernel32 = koffi.load("kernel32.dll");
    ntdll = koffi.load("ntdll.dll");
  } catch (cause) {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "native stable-root library load failed", { cause });
  }

  const HANDLE = koffi.pointer("MUSES_STABLE_ROOT_HANDLE_V0", koffi.opaque());
  const UNICODE_STRING = koffi.struct("MUSES_UNICODE_STRING_V0", {
    Length: "uint16",
    MaximumLength: "uint16",
    Buffer: "void *",
  });
  const OBJECT_ATTRIBUTES = koffi.struct("MUSES_OBJECT_ATTRIBUTES_V0", {
    Length: "uint32",
    RootDirectory: HANDLE,
    ObjectName: koffi.pointer(UNICODE_STRING),
    Attributes: "uint32",
    SecurityDescriptor: "void *",
    SecurityQualityOfService: "void *",
  });
  const IO_STATUS_BLOCK = koffi.struct("MUSES_IO_STATUS_BLOCK_V0", {
    Status: "intptr_t",
    Information: "uintptr_t",
  });
  const FILE_ATTRIBUTE_TAG_INFO = koffi.struct("MUSES_FILE_ATTRIBUTE_TAG_INFO_V0", {
    FileAttributes: "uint32",
    ReparseTag: "uint32",
  });
  const FILE_ID_INFO = koffi.struct("MUSES_FILE_ID_INFO_V0", {
    VolumeSerialNumber: "uint64",
    FileId: koffi.array("uint8", 16, "Array"),
  });
  const FILE_BASIC_INFO = koffi.struct("MUSES_FILE_BASIC_INFO_V0", {
    CreationTime: "int64",
    LastAccessTime: "int64",
    LastWriteTime: "int64",
    ChangeTime: "int64",
    FileAttributes: "uint32",
  });
  const BY_HANDLE_FILE_INFORMATION = koffi.struct("MUSES_BY_HANDLE_FILE_INFORMATION_V0", {
    dwFileAttributes: "uint32",
    ftCreationTimeLow: "uint32",
    ftCreationTimeHigh: "uint32",
    ftLastAccessTimeLow: "uint32",
    ftLastAccessTimeHigh: "uint32",
    ftLastWriteTimeLow: "uint32",
    ftLastWriteTimeHigh: "uint32",
    dwVolumeSerialNumber: "uint32",
    nFileSizeHigh: "uint32",
    nFileSizeLow: "uint32",
    nNumberOfLinks: "uint32",
    nFileIndexHigh: "uint32",
    nFileIndexLow: "uint32",
  });
  windowsNativeV0 = Object.freeze({
    HANDLE,
    UNICODE_STRING,
    OBJECT_ATTRIBUTES,
    IO_STATUS_BLOCK,
    FILE_ATTRIBUTE_TAG_INFO,
    FILE_ID_INFO,
    FILE_BASIC_INFO,
    BY_HANDLE_FILE_INFORMATION,
    CreateFileW: kernel32.func("__stdcall", "CreateFileW", HANDLE, [
      "str16", "uint32", "uint32", "void *", "uint32", "uint32", HANDLE,
    ]),
    CloseHandle: kernel32.func("__stdcall", "CloseHandle", "bool", [HANDLE]),
    GetFileInformationByHandleEx: kernel32.func("__stdcall", "GetFileInformationByHandleEx", "bool", [
      HANDLE, "int", "void *", "uint32",
    ]),
    GetFileInformationByHandle: kernel32.func("__stdcall", "GetFileInformationByHandle", "bool", [
      HANDLE, koffi.out(koffi.pointer(BY_HANDLE_FILE_INFORMATION)),
    ]),
    GetFileSizeEx: kernel32.func("__stdcall", "GetFileSizeEx", "bool", [HANDLE, koffi.out(koffi.pointer("int64"))]),
    SetFilePointerEx: kernel32.func("__stdcall", "SetFilePointerEx", "bool", [
      HANDLE, "int64", koffi.out(koffi.pointer("int64")), "uint32",
    ]),
    SetEndOfFile: kernel32.func("__stdcall", "SetEndOfFile", "bool", [HANDLE]),
    SetFileInformationByHandle: kernel32.func("__stdcall", "SetFileInformationByHandle", "bool", [
      HANDLE, "int", "void *", "uint32",
    ]),
    ReadFile: kernel32.func("__stdcall", "ReadFile", "bool", [
      HANDLE, "void *", "uint32", koffi.out(koffi.pointer("uint32")), "void *",
    ]),
    WriteFile: kernel32.func("__stdcall", "WriteFile", "bool", [
      HANDLE, "void *", "uint32", koffi.out(koffi.pointer("uint32")), "void *",
    ]),
    FlushFileBuffers: kernel32.func("__stdcall", "FlushFileBuffers", "bool", [HANDLE]),
    GetLastError: kernel32.func("__stdcall", "GetLastError", "uint32", []),
    NtCreateFile: ntdll.func("__stdcall", "NtCreateFile", "int32", [
      koffi.out(koffi.pointer(HANDLE)),
      "uint32",
      koffi.pointer(OBJECT_ATTRIBUTES),
      koffi.out(koffi.pointer(IO_STATUS_BLOCK)),
      "void *",
      "uint32",
      "uint32",
      "uint32",
      "uint32",
      "void *",
      "uint32",
    ]),
    NtSetInformationFile: ntdll.func("__stdcall", "NtSetInformationFile", "int32", [
      HANDLE,
      koffi.out(koffi.pointer(IO_STATUS_BLOCK)),
      "void *",
      "uint32",
      "int",
    ]),
    RtlNtStatusToDosError: ntdll.func("__stdcall", "RtlNtStatusToDosError", "uint32", ["int32"]),
  });
  return windowsNativeV0;
}

function windowsHandleAddressV0(handle: unknown): bigint {
  if (handle === null || handle === undefined) return 0n;
  return koffi.address(handle);
}

function assertWindowsHandleV0(handle: unknown, label: string): void {
  const address = windowsHandleAddressV0(handle);
  if (address === 0n || address === WINDOWS_INVALID_HANDLE) {
    const native = loadWindowsNativeV0();
    throw new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `${label} failed with Win32 error ${native.GetLastError()}`,
    );
  }
}

function windowsIdentityV0(handle: unknown): StableRootFileIdentityV0 {
  const native = loadWindowsNativeV0();
  const encoded = Buffer.alloc(koffi.sizeof(native.FILE_ID_INFO));
  if (!native.GetFileInformationByHandleEx(handle, WINDOWS_FILE_ID_INFO_CLASS, encoded, encoded.length)) {
    throw new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `FILE_ID_INFO query failed with Win32 error ${native.GetLastError()}`,
    );
  }
  const info = koffi.decode(encoded, native.FILE_ID_INFO) as {
    readonly VolumeSerialNumber?: number | bigint;
    readonly FileId?: readonly number[];
  };
  const fileId = info.FileId;
  if (info.VolumeSerialNumber === undefined || fileId === undefined || fileId.length !== 16) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "FILE_ID_INFO returned an incomplete identity");
  }
  return Object.freeze({
    volumeSerial: String(info.VolumeSerialNumber),
    fileIdHex: Buffer.from(fileId).toString("hex"),
  });
}

function sameIdentityV0(left: StableRootFileIdentityV0, right: StableRootFileIdentityV0): boolean {
  return left.volumeSerial === right.volumeSerial && left.fileIdHex === right.fileIdHex;
}

function assertWindowsDirectHandleV0(handle: unknown, expectDirectory: boolean, expectSingleLink: boolean): void {
  const native = loadWindowsNativeV0();
  const encodedTag = Buffer.alloc(koffi.sizeof(native.FILE_ATTRIBUTE_TAG_INFO));
  if (!native.GetFileInformationByHandleEx(
    handle,
    WINDOWS_FILE_ATTRIBUTE_TAG_INFO_CLASS,
    encodedTag,
    encodedTag.length,
  )) {
    throw new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `file attribute query failed with Win32 error ${native.GetLastError()}`,
    );
  }
  const tag = koffi.decode(encodedTag, native.FILE_ATTRIBUTE_TAG_INFO) as {
    readonly FileAttributes?: number;
    readonly ReparseTag?: number;
  };
  const attributes = tag.FileAttributes;
  if (attributes === undefined || (attributes & WINDOWS_FILE_ATTRIBUTE_REPARSE_POINT) !== 0) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root component is a reparse point");
  }
  const info: { dwFileAttributes?: number; nNumberOfLinks?: number } = {};
  if (!native.GetFileInformationByHandle(handle, info)) {
    throw new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `file identity query failed with Win32 error ${native.GetLastError()}`,
    );
  }
  const isDirectory = ((info.dwFileAttributes ?? 0) & 0x10) !== 0;
  if (isDirectory !== expectDirectory || (expectSingleLink && info.nNumberOfLinks !== 1)) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root handle has an invalid file kind/link count");
  }
}

function windowsRelativeComponentsV0(input: string, allowEmpty: boolean): readonly string[] {
  if (typeof input !== "string" || input.includes("\0") || /^[A-Za-z]:/.test(input) || input.startsWith("\\")) {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root relative path is invalid");
  }
  const components = input.split(/[\\/]+/).filter((component) => component.length > 0);
  const reservedDevice = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
  if (
    (!allowEmpty && components.length === 0) ||
    components.length > STABLE_ROOT_MAX_COMPONENTS_V0 ||
    Buffer.byteLength(components.join("/"), "utf8") > STABLE_ROOT_MAX_RELATIVE_BYTES_V0 ||
    components.some((component) =>
      component === "." || component === ".." ||
      /[\u0000-\u001f<>:"|?*]/.test(component) ||
      /[. ]$/.test(component) ||
      reservedDevice.test(component) ||
      component.length > STABLE_ROOT_MAX_COMPONENT_BYTES_V0 ||
      Buffer.byteLength(component, "utf8") > STABLE_ROOT_MAX_COMPONENT_BYTES_V0)
  ) {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root relative path escapes its root");
  }
  return Object.freeze(components);
}

function windowsOpenRelativeV0(input: {
  readonly parent: unknown;
  readonly name: string;
  readonly desiredAccess: number;
  readonly shareAccess: number;
  readonly disposition: number;
  readonly directory: boolean;
}): { readonly handle: unknown; readonly created: boolean } | undefined {
  const native = loadWindowsNativeV0();
  const nameBytes = Buffer.from(`${input.name}\0`, "utf16le");
  const unicode = {
    Length: nameBytes.length - 2,
    MaximumLength: nameBytes.length,
    Buffer: koffi.address(nameBytes),
  };
  const attributes = {
    Length: koffi.sizeof(native.OBJECT_ATTRIBUTES),
    RootDirectory: input.parent,
    ObjectName: unicode,
    Attributes: WINDOWS_OBJ_CASE_INSENSITIVE,
    SecurityDescriptor: null,
    SecurityQualityOfService: null,
  };
  const output: unknown[] = [null];
  const ioStatus: { Status?: number | bigint; Information?: number | bigint } = {};
  const status = native.NtCreateFile(
    output,
    input.desiredAccess,
    attributes,
    ioStatus,
    null,
    0,
    input.shareAccess,
    input.disposition,
    (input.directory ? WINDOWS_FILE_DIRECTORY_FILE : WINDOWS_FILE_NON_DIRECTORY_FILE) |
      WINDOWS_FILE_OPEN_REPARSE_POINT |
      WINDOWS_FILE_SYNCHRONOUS_IO_NONALERT,
    null,
    0,
  );
  if (status < 0) {
    const win32 = native.RtlNtStatusToDosError(status);
    if (win32 === 2 || win32 === 3) return undefined;
    if (win32 === 80 || win32 === 183) return undefined;
    throw new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `root-relative open failed with NTSTATUS 0x${(status >>> 0).toString(16)} / Win32 ${win32}`,
    );
  }
  const handle = output[0];
  assertWindowsHandleV0(handle, "root-relative open");
  try {
    assertWindowsDirectHandleV0(handle, input.directory, !input.directory);
    return Object.freeze({ handle, created: Number(ioStatus.Information ?? 0) === 2 });
  } catch (cause) {
    native.CloseHandle(handle);
    throw cause;
  }
}

function windowsFileSizeV0(handle: unknown): number {
  const native = loadWindowsNativeV0();
  const sizeOut: Array<number | bigint | null> = [null];
  if (!native.GetFileSizeEx(handle, sizeOut)) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root size read failed with Win32 error ${native.GetLastError()}`);
  }
  const raw = sizeOut[0];
  const size = typeof raw === "bigint" ? Number(raw) : typeof raw === "number" ? raw : Number.NaN;
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root size is not safely representable");
  }
  return size;
}

function windowsFileSnapshotV0(handle: unknown): StableRootFileSnapshotV0 {
  const native = loadWindowsNativeV0();
  const encoded = Buffer.alloc(koffi.sizeof(native.FILE_BASIC_INFO));
  if (!native.GetFileInformationByHandleEx(handle, 0, encoded, encoded.length)) {
    throw new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `stable-root basic info query failed with Win32 error ${native.GetLastError()}`,
    );
  }
  const info = koffi.decode(encoded, native.FILE_BASIC_INFO) as {
    readonly CreationTime?: number | bigint;
    readonly LastWriteTime?: number | bigint;
    readonly ChangeTime?: number | bigint;
  };
  if (info.CreationTime === undefined || info.LastWriteTime === undefined || info.ChangeTime === undefined) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root basic info is incomplete");
  }
  const creationTicks = BigInt(info.CreationTime);
  const unixTicks = creationTicks - 116_444_736_000_000_000n;
  const birthtimeMs = unixTicks > 0n && unixTicks / 10_000n <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(unixTicks / 10_000n)
    : undefined;
  return Object.freeze({
    identity: windowsIdentityV0(handle),
    size: windowsFileSizeV0(handle),
    mtimeToken: String(info.LastWriteTime),
    ctimeToken: String(info.ChangeTime),
    ...(birthtimeMs === undefined ? {} : { birthtimeMs }),
  });
}

function windowsSeekV0(handle: unknown, position: number): void {
  if (!Number.isSafeInteger(position) || position < 0) {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root file position is invalid");
  }
  const native = loadWindowsNativeV0();
  const next: Array<number | bigint | null> = [null];
  if (!native.SetFilePointerEx(handle, position, next, 0)) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root seek failed with Win32 error ${native.GetLastError()}`);
  }
  if (Number(next[0]) !== position) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root seek returned an unexpected position");
  }
}

function windowsWriteAllV0(handle: unknown, bytes: Buffer): void {
  const native = loadWindowsNativeV0();
  let offset = 0;
  while (offset < bytes.length) {
    const chunkLength = Math.min(WINDOWS_MAX_DWORD_IO_CHUNK, bytes.length - offset);
    const count: Array<number | null> = [null];
    if (!native.WriteFile(handle, bytes.subarray(offset, offset + chunkLength), chunkLength, count, null)) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root write failed with Win32 error ${native.GetLastError()}`);
    }
    const written = count[0] ?? 0;
    if (written <= 0) throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root write made no progress");
    offset += written;
  }
}

function windowsReadAllV0(handle: unknown, maxBytes: number): Buffer {
  const size = windowsFileSizeV0(handle);
  if (size > maxBytes) throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", `stable-root file exceeds ${maxBytes} bytes`);
  windowsSeekV0(handle, 0);
  const native = loadWindowsNativeV0();
  const output = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const chunkLength = Math.min(WINDOWS_MAX_DWORD_IO_CHUNK, size - offset);
    const count: Array<number | null> = [null];
    if (!native.ReadFile(handle, output.subarray(offset, offset + chunkLength), chunkLength, count, null)) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root read failed with Win32 error ${native.GetLastError()}`);
    }
    const read = count[0] ?? 0;
    if (read <= 0) throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root read was truncated");
    offset += read;
  }
  return output;
}

function windowsPublishRenameV0(
  handle: unknown,
  parent: unknown,
  targetLeaf: string,
  replaceExisting: boolean,
): "APPLIED" | "EXISTS" {
  const native = loadWindowsNativeV0();
  if (koffi.sizeof("void *") !== 8) {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root rename publisher requires a 64-bit process");
  }
  const name = Buffer.from(targetLeaf, "utf16le");
  const info = Buffer.alloc(20 + name.length);
  info.writeUInt8(replaceExisting ? 1 : 0, 0);
  info.writeBigUInt64LE(windowsHandleAddressV0(parent), 8);
  info.writeUInt32LE(name.length, 16);
  name.copy(info, 20);
  const ioStatus: { Status?: number | bigint; Information?: number | bigint } = {};
  const status = native.NtSetInformationFile(handle, ioStatus, info, info.length, WINDOWS_FILE_RENAME_INFO_CLASS);
  if (status >= 0) return "APPLIED";
  const error = native.RtlNtStatusToDosError(status);
  if (!replaceExisting && (error === 80 || error === 183)) return "EXISTS";
  throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root rename publish failed with Win32 error ${error}`);
}

function windowsDeleteOpenedLinkV0(handle: unknown): void {
  const native = loadWindowsNativeV0();
  const disposition = Buffer.from([1]);
  if (!native.SetFileInformationByHandle(
    handle,
    WINDOWS_FILE_DISPOSITION_INFO_CLASS,
    disposition,
    disposition.length,
  )) {
    throw new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `stable-root temporary-link cleanup failed with Win32 error ${native.GetLastError()}`,
    );
  }
}

function windowsListDirectoryV0(handle: unknown, maxEntries: number): readonly StableRootDirectoryEntryV0[] {
  const native = loadWindowsNativeV0();
  const output: StableRootDirectoryEntryV0[] = [];
  const buffer = Buffer.alloc(64 * 1024);
  let restart = true;
  for (;;) {
    buffer.fill(0);
    const ok = native.GetFileInformationByHandleEx(
      handle,
      restart ? WINDOWS_FILE_ID_BOTH_DIRECTORY_RESTART_INFO_CLASS : WINDOWS_FILE_ID_BOTH_DIRECTORY_INFO_CLASS,
      buffer,
      buffer.length,
    );
    restart = false;
    if (!ok) {
      const error = native.GetLastError();
      if (error === WINDOWS_ERROR_NO_MORE_FILES) break;
      throw new StableRootNativeErrorV0(
        "CONTEXT_HASH_MISMATCH",
        `stable-root directory enumeration failed with Win32 error ${error}`,
      );
    }
    let cursor = 0;
    for (;;) {
      if (cursor + 104 > buffer.length) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root directory entry header is truncated");
      }
      const next = buffer.readUInt32LE(cursor);
      const attributes = buffer.readUInt32LE(cursor + 56);
      const nameBytes = buffer.readUInt32LE(cursor + 60);
      if ((nameBytes & 1) !== 0 || nameBytes > STABLE_ROOT_MAX_COMPONENT_BYTES_V0 * 2 || cursor + 104 + nameBytes > buffer.length) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root directory entry name is invalid");
      }
      const name = buffer.toString("utf16le", cursor + 104, cursor + 104 + nameBytes);
      if (name !== "." && name !== "..") {
        windowsRelativeComponentsV0(name, false);
        if (output.length >= maxEntries) {
          throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root directory entry bound exceeded");
        }
        output.push(Object.freeze({
          name,
          kind: (attributes & WINDOWS_FILE_ATTRIBUTE_REPARSE_POINT) !== 0
            ? "OTHER"
            : (attributes & 0x10) !== 0
              ? "DIRECTORY"
              : "FILE",
        }));
      }
      if (next === 0) break;
      if (next < 104 || (next & 7) !== 0 || cursor + next >= buffer.length) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root directory entry chain is invalid");
      }
      cursor += next;
    }
  }
  return Object.freeze(output.sort((left, right) => left.name.localeCompare(right.name, "en")));
}

class WindowsStableRootMutableFileV0 implements StableRootMutableFileV0 {
  readonly created: boolean;
  readonly identity: StableRootFileIdentityV0;
  readonly #handle: unknown;
  readonly #assertRoot: () => void;
  #closed = false;

  constructor(handle: unknown, created: boolean, assertRoot: () => void) {
    this.#handle = handle;
    this.created = created;
    this.identity = windowsIdentityV0(handle);
    this.#assertRoot = assertRoot;
    assertWindowsDirectHandleV0(handle, false, true);
  }

  #assertOpen(): void {
    if (this.#closed) throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root mutable file is closed");
  }

  assertCurrent(): void {
    this.#assertOpen();
    this.#assertRoot();
    assertWindowsDirectHandleV0(this.#handle, false, true);
    if (!sameIdentityV0(this.identity, windowsIdentityV0(this.#handle))) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root mutable file identity changed");
    }
  }

  size(): number {
    return this.snapshot().size;
  }

  snapshot(): StableRootFileSnapshotV0 {
    this.assertCurrent();
    const snapshot = windowsFileSnapshotV0(this.#handle);
    const size = snapshot.size;
    if (size > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root mutable file exceeds its byte bound");
    }
    this.assertCurrent();
    return snapshot;
  }

  readExact(position: number, length: number): Buffer {
    if (!Number.isSafeInteger(position) || position < 0 || !Number.isSafeInteger(length) || length < 0 ||
      length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0 || position + length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root read length is invalid");
    }
    this.assertCurrent();
    windowsSeekV0(this.#handle, position);
    const native = loadWindowsNativeV0();
    const output = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const count: Array<number | null> = [null];
      const chunkLength = Math.min(STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0, WINDOWS_MAX_DWORD_IO_CHUNK, length - offset);
      if (!native.ReadFile(this.#handle, output.subarray(offset, offset + chunkLength), chunkLength, count, null)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root positioned read failed with Win32 error ${native.GetLastError()}`);
      }
      const read = count[0] ?? 0;
      if (read <= 0) throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root positioned read was truncated");
      offset += read;
    }
    this.assertCurrent();
    return output;
  }

  writeAll(position: number, bytes: Buffer): void {
    if (!Number.isSafeInteger(position) || position < 0 || !Buffer.isBuffer(bytes) ||
      bytes.length > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0 || position + bytes.length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root write bytes are invalid");
    }
    this.assertCurrent();
    windowsSeekV0(this.#handle, position);
    const native = loadWindowsNativeV0();
    let offset = 0;
    while (offset < bytes.length) {
      const count: Array<number | null> = [null];
      const chunkLength = Math.min(WINDOWS_MAX_DWORD_IO_CHUNK, bytes.length - offset);
      if (!native.WriteFile(this.#handle, bytes.subarray(offset, offset + chunkLength), chunkLength, count, null)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root positioned write failed with Win32 error ${native.GetLastError()}`);
      }
      const written = count[0] ?? 0;
      if (written <= 0) throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root positioned write made no progress");
      offset += written;
    }
    this.assertCurrent();
  }

  truncate(length: number): void {
    if (!Number.isSafeInteger(length) || length < 0 || length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root truncate length is invalid");
    }
    this.assertCurrent();
    windowsSeekV0(this.#handle, length);
    const native = loadWindowsNativeV0();
    if (!native.SetEndOfFile(this.#handle)) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root truncate failed with Win32 error ${native.GetLastError()}`);
    }
    this.assertCurrent();
  }

  fsync(): void {
    this.assertCurrent();
    const native = loadWindowsNativeV0();
    if (!native.FlushFileBuffers(this.#handle)) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root fsync failed with Win32 error ${native.GetLastError()}`);
    }
    this.assertCurrent();
  }

  close(): void {
    if (this.#closed) return;
    const native = loadWindowsNativeV0();
    let failure: unknown;
    try { this.assertCurrent(); } catch (cause) { failure = cause; }
    if (!native.CloseHandle(this.#handle)) failure ??= new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `stable-root mutable close failed with Win32 error ${native.GetLastError()}`,
    );
    this.#closed = true;
    if (failure !== undefined) throw failure;
  }
}

class WindowsStableRootIoV0 implements StableRootIoV0 {
  readonly rootDir: string;
  readonly rootIdentity: StableRootFileIdentityV0;
  readonly #ancestry: unknown[];
  readonly #directories = new Map<string, Readonly<{ handle: unknown; identity: StableRootFileIdentityV0 }>>();
  readonly #hooks: StableRootIoFaultHooksV0 | undefined;
  #closed = false;

  constructor(rootDir: string, hooks?: StableRootIoFaultHooksV0) {
    this.#hooks = hooks;
    const native = loadWindowsNativeV0();
    const absolute = resolve(rootDir);
    const root = parse(absolute).root;
    if (root.length === 0 || root.toLowerCase() === absolute.toLowerCase()) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "runtime root path is invalid");
    }
    const volume = native.CreateFileW(
      root,
      WINDOWS_FILE_LIST_DIRECTORY | WINDOWS_FILE_TRAVERSE | WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
      WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE,
      null,
      WINDOWS_OPEN_EXISTING,
      WINDOWS_FILE_FLAG_BACKUP_SEMANTICS | WINDOWS_FILE_FLAG_OPEN_REPARSE_POINT,
      null,
    );
    assertWindowsHandleV0(volume, "runtime volume root open");
    const ancestry: unknown[] = [volume];
    let current = volume;
    try {
      assertWindowsDirectHandleV0(volume, true, false);
      const components = windowsRelativeComponentsV0(relative(root, absolute), true);
      for (let index = 0; index < components.length; index += 1) {
        const component = components[index]!;
        const finalComponent = index === components.length - 1;
        const opened = windowsOpenRelativeV0({
          parent: current,
          name: component,
          desiredAccess: WINDOWS_FILE_LIST_DIRECTORY | WINDOWS_FILE_TRAVERSE |
            (finalComponent ? WINDOWS_FILE_ADD_FILE | WINDOWS_FILE_ADD_SUBDIRECTORY : 0) |
            WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
          shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE,
          disposition: WINDOWS_FILE_OPEN,
          directory: true,
        });
        if (opened === undefined) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "runtime root disappeared during native capture");
        }
        current = opened.handle;
        ancestry.push(current);
      }
      this.rootDir = absolute;
      this.rootIdentity = windowsIdentityV0(current);
      this.#ancestry = ancestry;
      this.#directories.set("", Object.freeze({ handle: current, identity: this.rootIdentity }));
    } catch (cause) {
      for (const handle of ancestry.reverse()) {
        try { native.CloseHandle(handle); } catch { /* preserve capture cause */ }
      }
      throw cause;
    }
  }

  #assertOpen(): void {
    if (this.#closed) throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable runtime root is closed");
  }

  #directory(relativeDirectory: string, create: boolean): Readonly<{ handle: unknown; identity: StableRootFileIdentityV0 }> {
    this.#assertOpen();
    const components = windowsRelativeComponentsV0(relativeDirectory, true);
    let key = "";
    let retained = this.#directories.get("")!;
    for (const component of components) {
      key = key.length === 0 ? component : `${key}/${component}`;
      const cached = this.#directories.get(key);
      if (cached !== undefined) {
        retained = cached;
        continue;
      }
      if (this.#directories.size >= STABLE_ROOT_MAX_RETAINED_DIRECTORIES_V0) {
        throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root retained directory bound exceeded");
      }
      const opened = windowsOpenRelativeV0({
        parent: retained.handle,
        name: component,
        desiredAccess: WINDOWS_FILE_LIST_DIRECTORY | WINDOWS_FILE_TRAVERSE |
          WINDOWS_FILE_ADD_FILE | WINDOWS_FILE_ADD_SUBDIRECTORY |
          WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
        shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
        disposition: create ? WINDOWS_FILE_OPEN_IF : WINDOWS_FILE_OPEN,
        directory: true,
      });
      if (opened === undefined) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root directory is absent: ${key}`);
      }
      retained = Object.freeze({ handle: opened.handle, identity: windowsIdentityV0(opened.handle) });
      this.#directories.set(key, retained);
    }
    return retained;
  }

  assertCurrent(): void {
    this.#assertOpen();
    for (const retained of this.#directories.values()) {
      if (!sameIdentityV0(retained.identity, windowsIdentityV0(retained.handle))) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable runtime root directory identity changed");
      }
      assertWindowsDirectHandleV0(retained.handle, true, false);
    }
    for (const [key, retained] of this.#directories) {
      if (key.length === 0) continue;
      const separator = key.lastIndexOf("/");
      const parentKey = separator < 0 ? "" : key.slice(0, separator);
      const leaf = separator < 0 ? key : key.slice(separator + 1);
      const parent = this.#directories.get(parentKey);
      if (parent === undefined) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root retained directory chain is incomplete");
      }
      const alias = windowsOpenRelativeV0({
        parent: parent.handle,
        name: leaf,
        desiredAccess: WINDOWS_FILE_LIST_DIRECTORY | WINDOWS_FILE_TRAVERSE |
          WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
        shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
        disposition: WINDOWS_FILE_OPEN,
        directory: true,
      });
      if (alias === undefined) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root retained directory alias is absent: ${key}`);
      }
      try {
        if (!sameIdentityV0(retained.identity, windowsIdentityV0(alias.handle))) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root retained directory alias changed: ${key}`);
        }
      } finally {
        if (!loadWindowsNativeV0().CloseHandle(alias.handle)) {
          throw new StableRootNativeErrorV0(
            "CONTEXT_HASH_MISMATCH",
            `stable-root alias close failed with Win32 error ${loadWindowsNativeV0().GetLastError()}`,
          );
        }
      }
    }
  }

  pinDirectory(relativeDirectory: string, create: boolean): StableRootFileIdentityV0 {
    this.assertCurrent();
    const retained = this.#directory(relativeDirectory, create);
    this.assertCurrent();
    return retained.identity;
  }

  #parentAndLeaf(relativePath: string): Readonly<{ parent: unknown; leaf: string }> {
    const components = windowsRelativeComponentsV0(relativePath, false);
    const leaf = components.at(-1)!;
    const parent = this.#directory(components.slice(0, -1).join("/"), false).handle;
    return Object.freeze({ parent, leaf });
  }

  openMutableFile(
    relativePath: string,
    disposition: "OPEN" | "CREATE" | "OPEN_OR_CREATE",
  ): StableRootMutableFileV0 | undefined {
    this.assertCurrent();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const opened = windowsOpenRelativeV0({
      parent,
      name: leaf,
      desiredAccess: WINDOWS_FILE_READ_DATA | WINDOWS_FILE_WRITE_DATA |
        WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
      shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
      disposition: disposition === "OPEN"
        ? WINDOWS_FILE_OPEN
        : disposition === "CREATE"
          ? WINDOWS_FILE_CREATE
          : WINDOWS_FILE_OPEN_IF,
      directory: false,
    });
    if (opened === undefined) return undefined;
    try {
      const expectedIdentity = windowsIdentityV0(opened.handle);
      const file = new WindowsStableRootMutableFileV0(opened.handle, opened.created, () => {
        this.assertCurrent();
        const alias = windowsOpenRelativeV0({
          parent,
          name: leaf,
          desiredAccess: WINDOWS_FILE_READ_DATA | WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
          shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
          disposition: WINDOWS_FILE_OPEN,
          directory: false,
        });
        if (alias === undefined) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root mutable file alias is absent");
        }
        try {
          if (!sameIdentityV0(expectedIdentity, windowsIdentityV0(alias.handle))) {
            throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root mutable file alias changed");
          }
        } finally {
          if (!loadWindowsNativeV0().CloseHandle(alias.handle)) {
            throw new StableRootNativeErrorV0(
              "CONTEXT_HASH_MISMATCH",
              `stable-root mutable alias close failed with Win32 error ${loadWindowsNativeV0().GetLastError()}`,
            );
          }
        }
      });
      this.assertCurrent();
      return file;
    } catch (cause) {
      loadWindowsNativeV0().CloseHandle(opened.handle);
      throw cause;
    }
  }

  readFile(relativePath: string, maxBytes: number): Buffer | undefined {
    return this.readFileWithMetadata(relativePath, maxBytes)?.bytes;
  }

  readFileWithMetadata(relativePath: string, maxBytes: number): StableRootFileReadV0 | undefined {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root read cap is invalid");
    }
    this.assertCurrent();
    const native = loadWindowsNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const opened = windowsOpenRelativeV0({
      parent,
      name: leaf,
      desiredAccess: WINDOWS_FILE_READ_DATA | WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
      // Immutable publishers retain WRITE/DELETE access until their final
      // post-rename flush/close. Readers must share those access modes so an
      // already-published epoch is observable during that bounded window;
      // the retained direct handle and identity checks remain the authority.
      shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
      disposition: WINDOWS_FILE_OPEN,
      directory: false,
    });
    if (opened === undefined) return undefined;
    const before = windowsFileSnapshotV0(opened.handle);
    try {
      const size = before.size;
      if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes) {
        throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", `stable-root file exceeds ${maxBytes} bytes`);
      }
      const output = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const chunkLength = Math.min(WINDOWS_MAX_DWORD_IO_CHUNK, size - offset);
        const chunk = output.subarray(offset, offset + chunkLength);
        const count: Array<number | null> = [null];
        if (!native.ReadFile(opened.handle, chunk, chunkLength, count, null)) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root read failed with Win32 error ${native.GetLastError()}`);
        }
        const read = count[0] ?? 0;
        if (read <= 0) throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root file changed during bounded read");
        offset += read;
      }
      const after = windowsFileSnapshotV0(opened.handle);
      if (
        !sameIdentityV0(before.identity, after.identity) || before.size !== after.size ||
        before.mtimeToken !== after.mtimeToken || before.ctimeToken !== after.ctimeToken
      ) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root file identity changed during read");
      }
      this.assertCurrent();
      return Object.freeze({ ...after, bytes: output });
    } finally {
      if (!native.CloseHandle(opened.handle)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root read close failed with Win32 error ${native.GetLastError()}`);
      }
    }
  }

  listDirectory(relativeDirectory: string, maxEntries: number): readonly StableRootDirectoryEntryV0[] {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > STABLE_ROOT_MAX_DIRECTORY_ENTRIES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root directory entry cap is invalid");
    }
    this.assertCurrent();
    const retained = this.#directory(relativeDirectory, false);
    const entries = windowsListDirectoryV0(retained.handle, maxEntries);
    this.assertCurrent();
    return entries;
  }

  fsyncDirectory(relativeDirectory: string): void {
    this.assertCurrent();
    const retained = this.#directory(relativeDirectory, false);
    const native = loadWindowsNativeV0();
    if (!native.FlushFileBuffers(retained.handle)) {
      throw new StableRootNativeErrorV0(
        "CONTEXT_HASH_MISMATCH",
        `stable-root directory fsync failed with Win32 error ${native.GetLastError()}`,
      );
    }
    this.assertCurrent();
  }

  writeFileExclusive(relativePath: string, bytes: Buffer): "APPLIED" | "EXISTS" {
    if (!Buffer.isBuffer(bytes) || bytes.length > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root write bytes are invalid");
    }
    this.assertCurrent();
    const native = loadWindowsNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const temporaryPrefix = `.${leaf}.muses-publish-v1.`;
    const retainedOrphanCount = windowsListDirectoryV0(parent, STABLE_ROOT_MAX_DIRECTORY_ENTRIES_V0)
      .filter((entry) => entry.kind === "FILE" && entry.name.startsWith(temporaryPrefix) && entry.name.endsWith(".tmp"))
      .length;
    if (retainedOrphanCount > STABLE_ROOT_MAX_PUBLICATION_ORPHANS_V1) {
      throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root retained publication orphan bound exceeded");
    }
    let temporaryLeaf: string | undefined;
    let opened: NonNullable<ReturnType<typeof windowsOpenRelativeV0>> | undefined;
    for (let attempt = 0; attempt < STABLE_ROOT_MAX_PUBLICATION_TEMP_ATTEMPTS_V1; attempt += 1) {
      const candidate = `${temporaryPrefix}${randomUUID()}.tmp`;
      windowsRelativeComponentsV0(candidate, false);
      const created = windowsOpenRelativeV0({
        parent,
        name: candidate,
        desiredAccess: WINDOWS_FILE_READ_DATA | WINDOWS_FILE_WRITE_DATA | WINDOWS_DELETE |
          WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
        shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
        disposition: WINDOWS_FILE_CREATE,
        directory: false,
      });
      if (created === undefined) continue;
      temporaryLeaf = candidate;
      opened = created;
      break;
    }
    if (opened === undefined || temporaryLeaf === undefined) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root could not allocate one unique publication temp");
    }
    let failure: unknown;
    let outcome: "APPLIED" | "EXISTS" | undefined;
    try {
      windowsSeekV0(opened.handle, 0);
      const split = bytes.length === 0 ? 0 : Math.max(1, Math.floor(bytes.length / 2));
      windowsWriteAllV0(opened.handle, bytes.subarray(0, split));
      this.#hooks?.duringPublicationTempWrite?.(relativePath);
      windowsWriteAllV0(opened.handle, bytes.subarray(split));
      windowsSeekV0(opened.handle, bytes.length);
      if (!native.SetEndOfFile(opened.handle)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root temp truncate failed with Win32 error ${native.GetLastError()}`);
      }
      if (!native.FlushFileBuffers(opened.handle)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root temp fsync failed with Win32 error ${native.GetLastError()}`);
      }
      this.#hooks?.afterPublicationTempFsync?.(relativePath);
      outcome = windowsPublishRenameV0(opened.handle, parent, leaf, false);
      if (!native.FlushFileBuffers(opened.handle)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root published file fsync failed with Win32 error ${native.GetLastError()}`);
      }
      assertWindowsDirectHandleV0(opened.handle, false, true);
      if (outcome === "EXISTS") {
        windowsDeleteOpenedLinkV0(opened.handle);
        if (!native.FlushFileBuffers(opened.handle)) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root cleanup fsync failed with Win32 error ${native.GetLastError()}`);
        }
      }
      this.#hooks?.afterPublicationPublishBeforeParentFsync?.(relativePath);
      if (!native.FlushFileBuffers(parent)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root parent fsync failed with Win32 error ${native.GetLastError()}`);
      }
      this.assertCurrent();
    } catch (cause) {
      failure = cause;
    }
    if (!native.CloseHandle(opened.handle)) failure ??= new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `stable-root write close failed with Win32 error ${native.GetLastError()}`,
    );
    if (failure !== undefined) throw failure;
    return outcome!;
  }

  replaceFile(relativePath: string, bytes: Buffer): void {
    if (!Buffer.isBuffer(bytes) || bytes.length > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root replacement bytes are invalid");
    }
    this.assertCurrent();
    const native = loadWindowsNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const temporaryPrefix = `.${leaf}.muses-replace-v1.`;
    const retainedOrphanCount = windowsListDirectoryV0(parent, STABLE_ROOT_MAX_DIRECTORY_ENTRIES_V0)
      .filter((entry) => entry.kind === "FILE" && entry.name.startsWith(temporaryPrefix) && entry.name.endsWith(".tmp"))
      .length;
    if (retainedOrphanCount > STABLE_ROOT_MAX_PUBLICATION_ORPHANS_V1) {
      throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root retained replacement orphan bound exceeded");
    }
    let opened: NonNullable<ReturnType<typeof windowsOpenRelativeV0>> | undefined;
    for (let attempt = 0; attempt < STABLE_ROOT_MAX_PUBLICATION_TEMP_ATTEMPTS_V1; attempt += 1) {
      const temporaryLeaf = `${temporaryPrefix}${randomUUID()}.tmp`;
      windowsRelativeComponentsV0(temporaryLeaf, false);
      opened = windowsOpenRelativeV0({
        parent,
        name: temporaryLeaf,
        desiredAccess: WINDOWS_FILE_READ_DATA | WINDOWS_FILE_WRITE_DATA | WINDOWS_DELETE |
          WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
        shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
        disposition: WINDOWS_FILE_CREATE,
        directory: false,
      });
      if (opened !== undefined) break;
    }
    if (opened === undefined) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root could not allocate one unique replacement temp");
    }
    let failure: unknown;
    try {
      windowsSeekV0(opened.handle, 0);
      const split = bytes.length === 0 ? 0 : Math.max(1, Math.floor(bytes.length / 2));
      windowsWriteAllV0(opened.handle, bytes.subarray(0, split));
      this.#hooks?.duringReplacementTempWrite?.(relativePath);
      windowsWriteAllV0(opened.handle, bytes.subarray(split));
      windowsSeekV0(opened.handle, bytes.length);
      if (!native.SetEndOfFile(opened.handle) || !native.FlushFileBuffers(opened.handle)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root replacement temp fsync failed with Win32 error ${native.GetLastError()}`);
      }
      windowsPublishRenameV0(opened.handle, parent, leaf, true);
      if (!native.FlushFileBuffers(opened.handle) || !native.FlushFileBuffers(parent)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root replacement durability failed with Win32 error ${native.GetLastError()}`);
      }
      this.assertCurrent();
    } catch (cause) {
      failure = cause;
    }
    if (!native.CloseHandle(opened.handle)) failure ??= new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `stable-root replacement close failed with Win32 error ${native.GetLastError()}`,
    );
    if (failure !== undefined) throw failure;
  }

  unlinkFile(relativePath: string): "REMOVED" | "ABSENT" {
    this.assertCurrent();
    const native = loadWindowsNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const opened = windowsOpenRelativeV0({
      parent,
      name: leaf,
      desiredAccess: WINDOWS_FILE_READ_DATA | WINDOWS_FILE_WRITE_DATA | WINDOWS_DELETE |
        WINDOWS_FILE_READ_ATTRIBUTES | WINDOWS_SYNCHRONIZE,
      shareAccess: WINDOWS_FILE_SHARE_READ | WINDOWS_FILE_SHARE_WRITE | WINDOWS_FILE_SHARE_DELETE,
      disposition: WINDOWS_FILE_OPEN,
      directory: false,
    });
    if (opened === undefined) return "ABSENT";
    let failure: unknown;
    try {
      if (!native.FlushFileBuffers(opened.handle)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root unlink file fsync failed with Win32 error ${native.GetLastError()}`);
      }
      windowsDeleteOpenedLinkV0(opened.handle);
      if (!native.FlushFileBuffers(parent)) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root unlink durability failed with Win32 error ${native.GetLastError()}`);
      }
      this.assertCurrent();
    } catch (cause) {
      failure = cause;
    }
    if (!native.CloseHandle(opened.handle)) failure ??= new StableRootNativeErrorV0(
      "CONTEXT_HASH_MISMATCH",
      `stable-root unlink close failed with Win32 error ${native.GetLastError()}`,
    );
    if (failure !== undefined) throw failure;
    return "REMOVED";
  }

  close(): void {
    if (this.#closed) return;
    const native = loadWindowsNativeV0();
    let failure: unknown;
    const unique = new Set<unknown>();
    for (const retained of this.#directories.values()) unique.add(retained.handle);
    for (const handle of this.#ancestry) unique.add(handle);
    for (const handle of [...unique].reverse()) {
      if (!native.CloseHandle(handle)) {
        failure ??= new StableRootNativeErrorV0(
          "CONTEXT_HASH_MISMATCH",
          `stable-root handle close failed with Win32 error ${native.GetLastError()}`,
        );
      }
    }
    this.#closed = true;
    if (failure !== undefined) throw failure;
  }
}

interface PosixStatV0 {
  readonly st_dev?: number | bigint;
  readonly st_ino?: number | bigint;
  readonly st_nlink?: number | bigint;
  readonly st_mode?: number;
  readonly st_size?: number | bigint;
  readonly st_mtim?: Readonly<{ tv_sec?: number | bigint; tv_nsec?: number | bigint }>;
  readonly st_ctim?: Readonly<{ tv_sec?: number | bigint; tv_nsec?: number | bigint }>;
}

interface PosixNativeV0 {
  readonly STAT: TypeObject;
  readonly open: KoffiFunc<(path: string, flags: number, mode: number) => number>;
  readonly openat: KoffiFunc<(directory: number, path: string, flags: number, mode: number) => number>;
  readonly mkdirat: KoffiFunc<(directory: number, path: string, mode: number) => number>;
  readonly renameat2: KoffiFunc<(
    oldDirectory: number,
    oldPath: string,
    newDirectory: number,
    newPath: string,
    flags: number,
  ) => number>;
  readonly unlinkat: KoffiFunc<(directory: number, path: string, flags: number) => number>;
  readonly renameat: KoffiFunc<(
    oldDirectory: number,
    oldPath: string,
    newDirectory: number,
    newPath: string,
  ) => number>;
  readonly close: KoffiFunc<(descriptor: number) => number>;
  readonly fstat: KoffiFunc<(descriptor: number, output: object) => number>;
  readonly read: KoffiFunc<(descriptor: number, buffer: Buffer, count: number) => number | bigint>;
  readonly write: KoffiFunc<(descriptor: number, buffer: Buffer, count: number) => number | bigint>;
  readonly pread: KoffiFunc<(descriptor: number, buffer: Buffer, count: number, offset: number | bigint) => number | bigint>;
  readonly pwrite: KoffiFunc<(descriptor: number, buffer: Buffer, count: number, offset: number | bigint) => number | bigint>;
  readonly ftruncate: KoffiFunc<(descriptor: number, length: number | bigint) => number>;
  readonly fsync: KoffiFunc<(descriptor: number) => number>;
  readonly statx: KoffiFunc<(
    directory: number,
    path: string,
    flags: number,
    mask: number,
    output: Buffer,
  ) => number>;
}

const POSIX_O_RDONLY = 0;
const POSIX_O_WRONLY = 1;
const POSIX_O_RDWR = 2;
const POSIX_O_CREAT = 0x40;
const POSIX_O_EXCL = 0x80;
const POSIX_O_DIRECTORY = 0x10000;
const POSIX_O_NOFOLLOW = 0x20000;
const POSIX_O_CLOEXEC = 0x80000;
const POSIX_S_IFMT = 0xf000;
const POSIX_S_IFREG = 0x8000;
const POSIX_S_IFDIR = 0x4000;
const POSIX_EEXIST = 17;
const POSIX_ENOENT = 2;
const POSIX_RENAME_NOREPLACE = 1;
const POSIX_AT_EMPTY_PATH = 0x1000;
const POSIX_AT_SYMLINK_NOFOLLOW = 0x100;
const POSIX_STATX_BTIME = 0x800;

let posixNativeV0: PosixNativeV0 | undefined;

function loadPosixNativeV0(): PosixNativeV0 {
  if (posixNativeV0 !== undefined) return posixNativeV0;
  if (platform() !== "linux") {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "POSIX stable-root I/O supports Linux only");
  }
  let libc;
  try {
    libc = koffi.load("libc.so.6");
  } catch (cause) {
    throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "native libc load failed", { cause });
  }
  const TIMESPEC = koffi.struct("MUSES_POSIX_TIMESPEC_V0", {
    tv_sec: "int64",
    tv_nsec: "int64",
  });
  const STAT = koffi.struct("MUSES_POSIX_STAT_V0", {
    st_dev: "uint64",
    st_ino: "uint64",
    st_nlink: "uint64",
    st_mode: "uint32",
    st_uid: "uint32",
    st_gid: "uint32",
    __pad0: "int32",
    st_rdev: "uint64",
    st_size: "int64",
    st_blksize: "int64",
    st_blocks: "int64",
    st_atim: TIMESPEC,
    st_mtim: TIMESPEC,
    st_ctim: TIMESPEC,
    __glibc_reserved0: "int64",
    __glibc_reserved1: "int64",
    __glibc_reserved2: "int64",
  });
  posixNativeV0 = Object.freeze({
    STAT,
    open: libc.func("int open(const char *path, int flags, uint32 mode)"),
    openat: libc.func("int openat(int dirfd, const char *path, int flags, uint32 mode)"),
    mkdirat: libc.func("int mkdirat(int dirfd, const char *path, uint32 mode)"),
    renameat2: libc.func("int renameat2(int olddirfd, const char *oldpath, int newdirfd, const char *newpath, uint32 flags)"),
    unlinkat: libc.func("int unlinkat(int dirfd, const char *path, int flags)"),
    renameat: libc.func("int renameat(int olddirfd, const char *oldpath, int newdirfd, const char *newpath)"),
    close: libc.func("int close(int fd)"),
    fstat: libc.func("int fstat(int fd, _Out_ MUSES_POSIX_STAT_V0 *statbuf)"),
    read: libc.func("int64 read(int fd, _Out_ uint8_t *buf, uint64 count)"),
    write: libc.func("int64 write(int fd, const uint8_t *buf, uint64 count)"),
    pread: libc.func("int64 pread(int fd, _Out_ uint8_t *buf, uint64 count, int64 offset)"),
    pwrite: libc.func("int64 pwrite(int fd, const uint8_t *buf, uint64 count, int64 offset)"),
    ftruncate: libc.func("int ftruncate(int fd, int64 length)"),
    fsync: libc.func("int fsync(int fd)"),
    statx: libc.func("int statx(int dirfd, const char *path, int flags, uint32 mask, _Out_ uint8_t *statxbuf)"),
  });
  return posixNativeV0;
}

function posixFailureV0(label: string): StableRootNativeErrorV0 {
  return new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `${label} failed with errno ${koffi.errno()}`);
}

function posixWriteAllAtV0(
  native: PosixNativeV0,
  descriptor: number,
  bytes: Buffer,
  position: number,
): void {
  let offset = 0;
  while (offset < bytes.length) {
    const written = Number(native.pwrite(
      descriptor,
      bytes.subarray(offset),
      bytes.length - offset,
      position + offset,
    ));
    if (!Number.isSafeInteger(written) || written <= 0) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root write made no progress");
    }
    offset += written;
  }
}

function posixListDirectoryDescriptorV0(
  descriptor: number,
  maxEntries: number,
): readonly StableRootDirectoryEntryV0[] {
  const entries: StableRootDirectoryEntryV0[] = [];
  let directory: ReturnType<typeof opendirSync> | undefined;
  try {
    directory = opendirSync(`/proc/self/fd/${descriptor}`);
    for (;;) {
      const entry = directory.readSync();
      if (entry === null) break;
      windowsRelativeComponentsV0(entry.name, false);
      if (entries.length >= maxEntries) {
        throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root directory entry bound exceeded");
      }
      entries.push(Object.freeze({
        name: entry.name,
        kind: entry.isSymbolicLink() ? "OTHER" : entry.isDirectory() ? "DIRECTORY" : entry.isFile() ? "FILE" : "OTHER",
      }));
    }
  } catch (cause) {
    if (cause instanceof StableRootNativeErrorV0) throw cause;
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root procfd enumeration failed", { cause });
  } finally {
    try { directory?.closeSync(); } catch (cause) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root procfd enumeration close failed", { cause });
    }
  }
  return Object.freeze(entries.sort((left, right) => left.name.localeCompare(right.name, "en")));
}

function posixStatV0(descriptor: number): Required<Pick<PosixStatV0, "st_dev" | "st_ino" | "st_nlink" | "st_mode" | "st_size" | "st_mtim" | "st_ctim">> {
  const native = loadPosixNativeV0();
  const stat: PosixStatV0 = {};
  if (native.fstat(descriptor, stat) !== 0) throw posixFailureV0("stable-root fstat");
  if (
    stat.st_dev === undefined || stat.st_ino === undefined || stat.st_nlink === undefined ||
    stat.st_mode === undefined || stat.st_size === undefined || stat.st_mtim === undefined || stat.st_ctim === undefined ||
    stat.st_mtim.tv_sec === undefined || stat.st_mtim.tv_nsec === undefined ||
    stat.st_ctim.tv_sec === undefined || stat.st_ctim.tv_nsec === undefined
  ) throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root fstat returned incomplete identity");
  return Object.freeze({
    st_dev: stat.st_dev,
    st_ino: stat.st_ino,
    st_nlink: stat.st_nlink,
    st_mode: stat.st_mode,
    st_size: stat.st_size,
    st_mtim: stat.st_mtim,
    st_ctim: stat.st_ctim,
  });
}

function posixIdentityV0(descriptor: number): StableRootFileIdentityV0 {
  const stat = posixStatV0(descriptor);
  return Object.freeze({
    volumeSerial: String(stat.st_dev),
    fileIdHex: BigInt(stat.st_ino).toString(16).padStart(32, "0"),
  });
}

function posixFileSnapshotV0(descriptor: number): StableRootFileSnapshotV0 {
  const stat = posixStatV0(descriptor);
  const size = Number(stat.st_size);
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root size is not safely representable");
  }
  let birthtimeMs: number | undefined;
  const encoded = Buffer.alloc(256);
  if (loadPosixNativeV0().statx(
    descriptor,
    "",
    POSIX_AT_EMPTY_PATH | POSIX_AT_SYMLINK_NOFOLLOW,
    POSIX_STATX_BTIME,
    encoded,
  ) === 0 && (encoded.readUInt32LE(0) & POSIX_STATX_BTIME) !== 0) {
    const seconds = encoded.readBigInt64LE(80);
    const nanos = BigInt(encoded.readUInt32LE(88));
    const millis = seconds * 1_000n + nanos / 1_000_000n;
    if (millis > 0n && millis <= BigInt(Number.MAX_SAFE_INTEGER)) birthtimeMs = Number(millis);
  }
  return Object.freeze({
    identity: posixIdentityV0(descriptor),
    size,
    mtimeToken: `${String(stat.st_mtim.tv_sec)}:${String(stat.st_mtim.tv_nsec)}`,
    ctimeToken: `${String(stat.st_ctim.tv_sec)}:${String(stat.st_ctim.tv_nsec)}`,
    ...(birthtimeMs === undefined ? {} : { birthtimeMs }),
  });
}

function assertPosixKindV0(descriptor: number, directory: boolean, singleLink: boolean): void {
  const stat = posixStatV0(descriptor);
  if ((stat.st_mode & POSIX_S_IFMT) !== (directory ? POSIX_S_IFDIR : POSIX_S_IFREG)) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root descriptor has an invalid file kind");
  }
  if (singleLink && BigInt(stat.st_nlink) !== 1n) {
    throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root authority file has multiple links");
  }
}

class PosixStableRootMutableFileV0 implements StableRootMutableFileV0 {
  readonly created: boolean;
  readonly identity: StableRootFileIdentityV0;
  readonly #descriptor: number;
  readonly #assertRoot: () => void;
  #closed = false;

  constructor(descriptor: number, created: boolean, assertRoot: () => void) {
    this.#descriptor = descriptor;
    this.created = created;
    this.identity = posixIdentityV0(descriptor);
    this.#assertRoot = assertRoot;
    assertPosixKindV0(descriptor, false, true);
  }

  #assertOpen(): void {
    if (this.#closed) throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root mutable file is closed");
  }

  assertCurrent(): void {
    this.#assertOpen();
    this.#assertRoot();
    assertPosixKindV0(this.#descriptor, false, true);
    if (!sameIdentityV0(this.identity, posixIdentityV0(this.#descriptor))) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root mutable file identity changed");
    }
  }

  size(): number {
    return this.snapshot().size;
  }

  snapshot(): StableRootFileSnapshotV0 {
    this.assertCurrent();
    const snapshot = posixFileSnapshotV0(this.#descriptor);
    if (snapshot.size > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root size is not safely representable");
    }
    this.assertCurrent();
    return snapshot;
  }

  readExact(position: number, length: number): Buffer {
    if (!Number.isSafeInteger(position) || position < 0 || !Number.isSafeInteger(length) || length < 0 ||
      length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0 || position + length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root positioned read bounds are invalid");
    }
    this.assertCurrent();
    const native = loadPosixNativeV0();
    const output = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const chunkLength = Math.min(STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0, length - offset);
      const read = Number(native.pread(
        this.#descriptor,
        output.subarray(offset, offset + chunkLength),
        chunkLength,
        position + offset,
      ));
      if (!Number.isSafeInteger(read) || read <= 0) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root positioned read was truncated");
      }
      offset += read;
    }
    this.assertCurrent();
    return output;
  }

  writeAll(position: number, bytes: Buffer): void {
    if (!Number.isSafeInteger(position) || position < 0 || !Buffer.isBuffer(bytes) ||
      bytes.length > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0 || position + bytes.length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root positioned write bounds are invalid");
    }
    this.assertCurrent();
    const native = loadPosixNativeV0();
    let offset = 0;
    while (offset < bytes.length) {
      const written = Number(native.pwrite(this.#descriptor, bytes.subarray(offset), bytes.length - offset, position + offset));
      if (!Number.isSafeInteger(written) || written <= 0) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root positioned write made no progress");
      }
      offset += written;
    }
    this.assertCurrent();
  }

  truncate(length: number): void {
    if (!Number.isSafeInteger(length) || length < 0 || length > STABLE_ROOT_MAX_MUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root truncate length is invalid");
    }
    this.assertCurrent();
    if (loadPosixNativeV0().ftruncate(this.#descriptor, length) !== 0) throw posixFailureV0("stable-root truncate");
    this.assertCurrent();
  }

  fsync(): void {
    this.assertCurrent();
    if (loadPosixNativeV0().fsync(this.#descriptor) !== 0) throw posixFailureV0("stable-root mutable fsync");
    this.assertCurrent();
  }

  close(): void {
    if (this.#closed) return;
    const native = loadPosixNativeV0();
    let failure: unknown;
    try { this.assertCurrent(); } catch (cause) { failure = cause; }
    if (native.close(this.#descriptor) !== 0) failure ??= posixFailureV0("stable-root mutable close");
    this.#closed = true;
    if (failure !== undefined) throw failure;
  }
}

class PosixStableRootIoV0 implements StableRootIoV0 {
  readonly rootDir: string;
  readonly rootIdentity: StableRootFileIdentityV0;
  readonly #ancestry: number[];
  readonly #ancestryAliases: ReadonlyArray<Readonly<{
    parent: number;
    leaf: string;
    descriptor: number;
    identity: StableRootFileIdentityV0;
  }>>;
  readonly #directories = new Map<string, Readonly<{ descriptor: number; identity: StableRootFileIdentityV0 }>>();
  readonly #hooks: StableRootIoFaultHooksV0 | undefined;
  #closed = false;

  constructor(rootDir: string, hooks?: StableRootIoFaultHooksV0) {
    this.#hooks = hooks;
    const native = loadPosixNativeV0();
    const absolute = resolve(rootDir);
    if (absolute === sep) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "authority root cannot be the volume root");
    }
    const volume = native.open(sep, POSIX_O_RDONLY | POSIX_O_DIRECTORY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC, 0);
    if (volume < 0) throw posixFailureV0("runtime volume root open");
    const ancestry: number[] = [volume];
    const ancestryAliases: Array<Readonly<{
      parent: number;
      leaf: string;
      descriptor: number;
      identity: StableRootFileIdentityV0;
    }>> = [];
    let current = volume;
    try {
      assertPosixKindV0(volume, true, false);
      for (const component of windowsRelativeComponentsV0(relative(sep, absolute), true)) {
        const next = native.openat(
          current,
          component,
          POSIX_O_RDONLY | POSIX_O_DIRECTORY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
          0,
        );
        if (next < 0) throw posixFailureV0("runtime root component open");
        assertPosixKindV0(next, true, false);
        ancestryAliases.push(Object.freeze({
          parent: current,
          leaf: component,
          descriptor: next,
          identity: posixIdentityV0(next),
        }));
        ancestry.push(next);
        current = next;
      }
      const procProbe = native.open(
        `/proc/self/fd/${current}`,
        POSIX_O_RDONLY | POSIX_O_DIRECTORY | POSIX_O_CLOEXEC,
        0,
      );
      if (procProbe < 0) {
        throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "/proc/self/fd stable-root probe is unavailable");
      }
      try {
        if (!sameIdentityV0(posixIdentityV0(current), posixIdentityV0(procProbe))) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "/proc/self/fd root identity differs from the retained descriptor");
        }
      } finally {
        if (native.close(procProbe) !== 0) throw posixFailureV0("procfd probe close");
      }
      this.rootDir = absolute;
      this.rootIdentity = posixIdentityV0(current);
      this.#ancestry = ancestry;
      this.#ancestryAliases = Object.freeze(ancestryAliases);
      this.#directories.set("", Object.freeze({ descriptor: current, identity: this.rootIdentity }));
    } catch (cause) {
      for (const descriptor of ancestry.reverse()) {
        try { native.close(descriptor); } catch { /* preserve capture cause */ }
      }
      throw cause;
    }
  }

  #assertOpen(): void {
    if (this.#closed) throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable runtime root is closed");
  }

  #directory(relativeDirectory: string, create: boolean): Readonly<{ descriptor: number; identity: StableRootFileIdentityV0 }> {
    this.#assertOpen();
    const native = loadPosixNativeV0();
    const components = windowsRelativeComponentsV0(relativeDirectory, true);
    let key = "";
    let retained = this.#directories.get("")!;
    for (const component of components) {
      key = key.length === 0 ? component : `${key}/${component}`;
      const cached = this.#directories.get(key);
      if (cached !== undefined) {
        retained = cached;
        continue;
      }
      if (this.#directories.size >= STABLE_ROOT_MAX_RETAINED_DIRECTORIES_V0) {
        throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root retained directory bound exceeded");
      }
      let descriptor = native.openat(
        retained.descriptor,
        component,
        POSIX_O_RDONLY | POSIX_O_DIRECTORY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
        0,
      );
      if (descriptor < 0 && create && koffi.errno() === POSIX_ENOENT) {
        if (native.mkdirat(retained.descriptor, component, 0o700) !== 0 && koffi.errno() !== POSIX_EEXIST) {
          throw posixFailureV0("stable-root mkdirat");
        }
        if (native.fsync(retained.descriptor) !== 0) throw posixFailureV0("stable-root parent fsync");
        descriptor = native.openat(
          retained.descriptor,
          component,
          POSIX_O_RDONLY | POSIX_O_DIRECTORY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
          0,
        );
      }
      if (descriptor < 0) throw posixFailureV0("stable-root directory openat");
      assertPosixKindV0(descriptor, true, false);
      retained = Object.freeze({ descriptor, identity: posixIdentityV0(descriptor) });
      this.#directories.set(key, retained);
    }
    return retained;
  }

  assertCurrent(): void {
    this.#assertOpen();
    const native = loadPosixNativeV0();
    for (const retained of this.#ancestryAliases) {
      const alias = native.openat(
        retained.parent,
        retained.leaf,
        POSIX_O_RDONLY | POSIX_O_DIRECTORY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
        0,
      );
      if (alias < 0) throw posixFailureV0("stable-root retained ancestry alias openat");
      try {
        if (!sameIdentityV0(retained.identity, posixIdentityV0(alias))) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root retained ancestry alias changed");
        }
      } finally {
        if (native.close(alias) !== 0) throw posixFailureV0("stable-root retained ancestry alias close");
      }
    }
    for (const retained of this.#directories.values()) {
      if (!sameIdentityV0(retained.identity, posixIdentityV0(retained.descriptor))) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable runtime root directory identity changed");
      }
      assertPosixKindV0(retained.descriptor, true, false);
    }
    for (const [key, retained] of this.#directories) {
      if (key.length === 0) continue;
      const separator = key.lastIndexOf("/");
      const parentKey = separator < 0 ? "" : key.slice(0, separator);
      const leaf = separator < 0 ? key : key.slice(separator + 1);
      const parent = this.#directories.get(parentKey);
      if (parent === undefined) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root retained directory chain is incomplete");
      }
      const alias = native.openat(
        parent.descriptor,
        leaf,
        POSIX_O_RDONLY | POSIX_O_DIRECTORY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
        0,
      );
      if (alias < 0) throw posixFailureV0("stable-root retained directory alias openat");
      try {
        if (!sameIdentityV0(retained.identity, posixIdentityV0(alias))) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", `stable-root retained directory alias changed: ${key}`);
        }
      } finally {
        if (native.close(alias) !== 0) throw posixFailureV0("stable-root retained directory alias close");
      }
    }
  }

  pinDirectory(relativeDirectory: string, create: boolean): StableRootFileIdentityV0 {
    this.assertCurrent();
    const retained = this.#directory(relativeDirectory, create);
    this.assertCurrent();
    return retained.identity;
  }

  #parentAndLeaf(relativePath: string): Readonly<{ parent: number; leaf: string }> {
    const components = windowsRelativeComponentsV0(relativePath, false);
    return Object.freeze({
      parent: this.#directory(components.slice(0, -1).join("/"), false).descriptor,
      leaf: components.at(-1)!,
    });
  }

  openMutableFile(
    relativePath: string,
    disposition: "OPEN" | "CREATE" | "OPEN_OR_CREATE",
  ): StableRootMutableFileV0 | undefined {
    this.assertCurrent();
    const native = loadPosixNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    let created = false;
    let descriptor: number;
    if (disposition === "OPEN") {
      descriptor = native.openat(parent, leaf, POSIX_O_RDWR | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC, 0);
      if (descriptor < 0 && koffi.errno() === POSIX_ENOENT) return undefined;
    } else {
      descriptor = native.openat(
        parent,
        leaf,
        POSIX_O_RDWR | POSIX_O_CREAT | POSIX_O_EXCL | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
        0o600,
      );
      if (descriptor >= 0) {
        created = true;
        if (native.fsync(parent) !== 0) {
          native.close(descriptor);
          throw posixFailureV0("stable-root mutable parent fsync");
        }
      } else if (koffi.errno() === POSIX_EEXIST && disposition === "OPEN_OR_CREATE") {
        descriptor = native.openat(parent, leaf, POSIX_O_RDWR | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC, 0);
      } else if (koffi.errno() === POSIX_EEXIST) {
        return undefined;
      }
    }
    if (descriptor < 0) throw posixFailureV0("stable-root mutable openat");
    try {
      const expectedIdentity = posixIdentityV0(descriptor);
      const file = new PosixStableRootMutableFileV0(descriptor, created, () => {
        this.assertCurrent();
        const alias = native.openat(parent, leaf, POSIX_O_RDONLY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC, 0);
        if (alias < 0) throw posixFailureV0("stable-root mutable alias openat");
        try {
          assertPosixKindV0(alias, false, true);
          if (!sameIdentityV0(expectedIdentity, posixIdentityV0(alias))) {
            throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root mutable file alias changed");
          }
        } finally {
          if (native.close(alias) !== 0) throw posixFailureV0("stable-root mutable alias close");
        }
      });
      this.assertCurrent();
      return file;
    } catch (cause) {
      native.close(descriptor);
      throw cause;
    }
  }

  readFile(relativePath: string, maxBytes: number): Buffer | undefined {
    return this.readFileWithMetadata(relativePath, maxBytes)?.bytes;
  }

  readFileWithMetadata(relativePath: string, maxBytes: number): StableRootFileReadV0 | undefined {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root read cap is invalid");
    }
    this.assertCurrent();
    const native = loadPosixNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const descriptor = native.openat(parent, leaf, POSIX_O_RDONLY | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC, 0);
    if (descriptor < 0) {
      if (koffi.errno() === POSIX_ENOENT) return undefined;
      throw posixFailureV0("stable-root file openat");
    }
    try {
      assertPosixKindV0(descriptor, false, true);
      const before = posixFileSnapshotV0(descriptor);
      const size = before.size;
      if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes) {
        throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", `stable-root file exceeds ${maxBytes} bytes`);
      }
      const output = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const read = Number(native.read(descriptor, output.subarray(offset), size - offset));
        if (!Number.isSafeInteger(read) || read <= 0) {
          throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root file changed during bounded read");
        }
        offset += read;
      }
      const after = posixFileSnapshotV0(descriptor);
      if (
        !sameIdentityV0(before.identity, after.identity) || before.size !== after.size ||
        before.mtimeToken !== after.mtimeToken || before.ctimeToken !== after.ctimeToken
      ) {
        throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root file identity changed during read");
      }
      this.assertCurrent();
      return Object.freeze({ ...after, bytes: output });
    } finally {
      if (native.close(descriptor) !== 0) throw posixFailureV0("stable-root file close");
    }
  }

  listDirectory(relativeDirectory: string, maxEntries: number): readonly StableRootDirectoryEntryV0[] {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > STABLE_ROOT_MAX_DIRECTORY_ENTRIES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root directory entry cap is invalid");
    }
    this.assertCurrent();
    const retained = this.#directory(relativeDirectory, false);
    const entries = posixListDirectoryDescriptorV0(retained.descriptor, maxEntries);
    this.assertCurrent();
    return entries;
  }

  fsyncDirectory(relativeDirectory: string): void {
    this.assertCurrent();
    const retained = this.#directory(relativeDirectory, false);
    if (loadPosixNativeV0().fsync(retained.descriptor) !== 0) {
      throw posixFailureV0("stable-root directory fsync");
    }
    this.assertCurrent();
  }

  writeFileExclusive(relativePath: string, bytes: Buffer): "APPLIED" | "EXISTS" {
    if (!Buffer.isBuffer(bytes) || bytes.length > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root write bytes are invalid");
    }
    this.assertCurrent();
    const native = loadPosixNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const temporaryPrefix = `.${leaf}.muses-publish-v1.`;
    const retainedOrphanCount = posixListDirectoryDescriptorV0(parent, STABLE_ROOT_MAX_DIRECTORY_ENTRIES_V0)
      .filter((entry) => entry.kind === "FILE" && entry.name.startsWith(temporaryPrefix) && entry.name.endsWith(".tmp"))
      .length;
    if (retainedOrphanCount > STABLE_ROOT_MAX_PUBLICATION_ORPHANS_V1) {
      throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root retained publication orphan bound exceeded");
    }
    let temporaryLeaf: string | undefined;
    let descriptor = -1;
    for (let attempt = 0; attempt < STABLE_ROOT_MAX_PUBLICATION_TEMP_ATTEMPTS_V1; attempt += 1) {
      const candidate = `${temporaryPrefix}${randomUUID()}.tmp`;
      windowsRelativeComponentsV0(candidate, false);
      descriptor = native.openat(
        parent,
        candidate,
        POSIX_O_RDWR | POSIX_O_CREAT | POSIX_O_EXCL | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
        0o600,
      );
      if (descriptor >= 0) {
        temporaryLeaf = candidate;
        break;
      }
      if (koffi.errno() !== POSIX_EEXIST) throw posixFailureV0("stable-root temporary create");
    }
    if (descriptor < 0 || temporaryLeaf === undefined) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root could not allocate one unique publication temp");
    }
    let failure: unknown;
    let outcome: "APPLIED" | "EXISTS" | undefined;
    try {
      assertPosixKindV0(descriptor, false, true);
      const split = bytes.length === 0 ? 0 : Math.max(1, Math.floor(bytes.length / 2));
      posixWriteAllAtV0(native, descriptor, bytes.subarray(0, split), 0);
      this.#hooks?.duringPublicationTempWrite?.(relativePath);
      posixWriteAllAtV0(native, descriptor, bytes.subarray(split), split);
      if (native.ftruncate(descriptor, bytes.length) !== 0) throw posixFailureV0("stable-root temp truncate");
      if (native.fsync(descriptor) !== 0) throw posixFailureV0("stable-root temp fsync");
      this.#hooks?.afterPublicationTempFsync?.(relativePath);
      if (native.renameat2(parent, temporaryLeaf, parent, leaf, POSIX_RENAME_NOREPLACE) === 0) {
        outcome = "APPLIED";
      } else if (koffi.errno() === POSIX_EEXIST) {
        outcome = "EXISTS";
        if (native.unlinkat(parent, temporaryLeaf, 0) !== 0) {
          throw posixFailureV0("stable-root losing publication temp unlink");
        }
      } else {
        // ENOSYS/EINVAL/unsupported filesystems are deliberately fatal.  A
        // hard-link fallback creates a crash-visible two-link authority state.
        throw posixFailureV0("stable-root atomic no-replace publish");
      }
      this.#hooks?.afterPublicationPublishBeforeParentFsync?.(relativePath);
      if (native.fsync(parent) !== 0) throw posixFailureV0("stable-root parent fsync");
      this.assertCurrent();
    } catch (cause) {
      failure = cause;
    }
    if (native.close(descriptor) !== 0) failure ??= posixFailureV0("stable-root temp close");
    if (failure !== undefined) throw failure;
    return outcome!;
  }

  replaceFile(relativePath: string, bytes: Buffer): void {
    if (!Buffer.isBuffer(bytes) || bytes.length > STABLE_ROOT_MAX_IMMUTABLE_BYTES_V0) {
      throw new StableRootNativeErrorV0("CONTRACT_EDGE_MISMATCH", "stable-root replacement bytes are invalid");
    }
    this.assertCurrent();
    const native = loadPosixNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    const temporaryPrefix = `.${leaf}.muses-replace-v1.`;
    const retainedOrphanCount = posixListDirectoryDescriptorV0(parent, STABLE_ROOT_MAX_DIRECTORY_ENTRIES_V0)
      .filter((entry) => entry.kind === "FILE" && entry.name.startsWith(temporaryPrefix) && entry.name.endsWith(".tmp"))
      .length;
    if (retainedOrphanCount > STABLE_ROOT_MAX_PUBLICATION_ORPHANS_V1) {
      throw new StableRootNativeErrorV0("CONTEXT_WORK_LIMIT", "stable-root retained replacement orphan bound exceeded");
    }
    let temporaryLeaf: string | undefined;
    let descriptor = -1;
    for (let attempt = 0; attempt < STABLE_ROOT_MAX_PUBLICATION_TEMP_ATTEMPTS_V1; attempt += 1) {
      const candidate = `${temporaryPrefix}${randomUUID()}.tmp`;
      windowsRelativeComponentsV0(candidate, false);
      descriptor = native.openat(
        parent,
        candidate,
        POSIX_O_RDWR | POSIX_O_CREAT | POSIX_O_EXCL | POSIX_O_NOFOLLOW | POSIX_O_CLOEXEC,
        0o600,
      );
      if (descriptor >= 0) {
        temporaryLeaf = candidate;
        break;
      }
      if (koffi.errno() !== POSIX_EEXIST) throw posixFailureV0("stable-root replacement temp create");
    }
    if (descriptor < 0 || temporaryLeaf === undefined) {
      throw new StableRootNativeErrorV0("CONTEXT_HASH_MISMATCH", "stable-root could not allocate one unique replacement temp");
    }
    let failure: unknown;
    try {
      assertPosixKindV0(descriptor, false, true);
      const split = bytes.length === 0 ? 0 : Math.max(1, Math.floor(bytes.length / 2));
      posixWriteAllAtV0(native, descriptor, bytes.subarray(0, split), 0);
      this.#hooks?.duringReplacementTempWrite?.(relativePath);
      posixWriteAllAtV0(native, descriptor, bytes.subarray(split), split);
      if (native.ftruncate(descriptor, bytes.length) !== 0 || native.fsync(descriptor) !== 0) {
        throw posixFailureV0("stable-root replacement temp durability");
      }
      if (native.renameat(parent, temporaryLeaf, parent, leaf) !== 0) throw posixFailureV0("stable-root replacement renameat");
      if (native.fsync(parent) !== 0) throw posixFailureV0("stable-root replacement parent fsync");
      this.assertCurrent();
    } catch (cause) {
      failure = cause;
    }
    if (native.close(descriptor) !== 0) failure ??= posixFailureV0("stable-root replacement close");
    if (failure !== undefined) throw failure;
  }

  unlinkFile(relativePath: string): "REMOVED" | "ABSENT" {
    this.assertCurrent();
    const native = loadPosixNativeV0();
    const { parent, leaf } = this.#parentAndLeaf(relativePath);
    if (native.unlinkat(parent, leaf, 0) !== 0) {
      if (koffi.errno() === POSIX_ENOENT) return "ABSENT";
      throw posixFailureV0("stable-root unlinkat");
    }
    if (native.fsync(parent) !== 0) throw posixFailureV0("stable-root unlink parent fsync");
    this.assertCurrent();
    return "REMOVED";
  }

  close(): void {
    if (this.#closed) return;
    const native = loadPosixNativeV0();
    let failure: unknown;
    const unique = new Set<number>();
    for (const retained of this.#directories.values()) unique.add(retained.descriptor);
    for (const descriptor of this.#ancestry) unique.add(descriptor);
    for (const descriptor of [...unique].reverse()) {
      if (native.close(descriptor) !== 0) failure ??= posixFailureV0("stable-root descriptor close");
    }
    this.#closed = true;
    if (failure !== undefined) throw failure;
  }
}

/**
 * Capture one stable authority root.  Missing-root provisioning intentionally
 * stays outside this function and remains the single documented Task15 initial
 * entry waiver.  Once captured, no operation in this API falls back to Node
 * path I/O.
 */
export function openStableRuntimeRootIoV0(rootDir: string, hooks?: StableRootIoFaultHooksV0): StableRootIoV0 {
  if (platform() === "win32") return new WindowsStableRootIoV0(rootDir, hooks);
  if (platform() === "linux") return new PosixStableRootIoV0(rootDir, hooks);
  throw new StableRootNativeErrorV0(
    "CONTRACT_EDGE_MISMATCH",
    `stable-root native I/O is unavailable for ${platform()}; no path-based fallback is permitted`,
  );
}

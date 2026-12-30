# Loads the fast-forward library into a running game: inject.py FOLDER PID...
# FOLDER has speed64.so and speed32.so. Only Wine's processes are touched, and only one thread of each
# for a moment: one that waits inside Wine, so it holds none of the locks that loading needs.
import ctypes as C, os, re, signal, struct, sys, time

libc = C.CDLL(None, use_errno=True)
libc.ptrace.argtypes = [C.c_long, C.c_long, C.c_void_p, C.c_void_p]
libc.ptrace.restype = C.c_long
CONT, DETACH, GETREGSET, SETREGSET, SEIZE, INTERRUPT = 7, 17, 0x4204, 0x4205, 0x4206, 0x4207
PRSTATUS, XSTATE, WALL = 1, 0x202, 0x40000000


class Vec(C.Structure):
    _fields_ = [('base', C.c_void_p), ('len', C.c_size_t)]


def pt(req, tid, addr=0, data=0):
    r = libc.ptrace(req, tid, addr, data)
    if r < 0:
        raise OSError(C.get_errno(), os.strerror(C.get_errno()))
    return r


def getset(tid, which, size):
    buf = C.create_string_buffer(size)
    v = Vec(C.addressof(buf), size)
    pt(GETREGSET, tid, which, C.addressof(v))
    return buf.raw[:v.len]


def setset(tid, which, raw):
    buf = C.create_string_buffer(raw, len(raw))
    v = Vec(C.addressof(buf), len(raw))
    pt(SETREGSET, tid, which, C.addressof(v))


def maps(pid):
    for l in open(f'/proc/{pid}/maps'):
        m = re.match(r'(\w+)-(\w+) (\S+) (\w+) \S+ \d+\s*(.*)', l)
        yield int(m[1], 16), int(m[2], 16), m[3], int(m[4], 16), m[5]


# Where a function of the process's C library is.
def symbol(pid, names):
    libs = {}
    for lo, _, _, off, path in maps(pid):
        if re.search(r'/lib(c|dl)[.-][^/]*so', path) and off == 0:
            libs.setdefault(path, lo)
    for path, base in libs.items():
        data = open(f'/proc/{pid}/root{path}', 'rb').read()
        wide = data[4] == 2
        shoff, = struct.unpack_from('<Q' if wide else '<I', data, 40 if wide else 32)
        size, count = struct.unpack_from('<HH', data, 58 if wide else 46)
        secs = [struct.unpack_from('<IIQQQQIIQQ' if wide else '<10I', data, shoff + i * size) for i in range(count)]
        for s in secs:
            if s[1] != 11:   # .dynsym
                continue
            text = secs[s[6]][4]
            for at in range(s[4], s[4] + s[5], 24 if wide else 16):
                name, value = struct.unpack_from('<I4xQ' if wide else '<II', data, at)
                if value and any(data.startswith(n + b'\0', text + name) for n in names):
                    return base + value
    raise RuntimeError('dlopen was not found')


# A thread that waits in Wine: ntsync, fsync, a reply of the wineserver, or the wineserver's own wait.
def waiting(pid, wide, server):
    for tid in sorted(map(int, os.listdir(f'/proc/{pid}/task'))):
        try:
            f = open(f'/proc/{pid}/task/{tid}/syscall').read().split()
        except OSError:
            continue
        if len(f) < 9:
            continue
        nr, req = int(f[0]), int(f[2], 16) & 0xffffffff
        if server:
            if nr in (232, 281, 441, 7):   # epoll_wait, epoll_pwait, epoll_pwait2, poll
                return tid
        elif nr == (16 if wide else 54) and req in (0xc0284e82, 0xc0284e83) or nr == 449:
            return tid
    return None


def stopped(tid):
    _, status = os.waitpid(tid, WALL)
    if not os.WIFSTOPPED(status):
        raise RuntimeError('the game ended')
    return os.WSTOPSIG(status), status >> 16


def load(pid, folder):
    exe = os.readlink(f'/proc/{pid}/exe')
    paths = [m[4] for m in maps(pid)]
    server = os.path.basename(exe).startswith('wineserver')
    if not server and not any(p.endswith('/ntdll.so') for p in paths):
        return 'not Wine'
    wide = open(f'/proc/{pid}/exe', 'rb').read(5)[4] == 2
    lib = f"{folder}/{'speed64.so' if wide else 'speed32.so'}"
    if any(p == lib for p in paths):
        return 'has it'
    if not os.path.exists(f'/proc/{pid}/root{lib}'):
        raise RuntimeError('the game cannot see the fast-forward library')
    dlopen = symbol(pid, [b'dlopen', b'__libc_dlopen_mode'])
    for _ in range(60):
        tid = waiting(pid, wide, server)
        if tid:
            break
        time.sleep(0.02)
    else:
        raise RuntimeError('the game was too busy')
    pt(SEIZE, tid)
    regs = None
    try:
        pt(INTERRUPT, tid)
        stopped(tid)
        regs, fp = getset(tid, PRSTATUS, 512), getset(tid, XSTATE, 16384)
        mem = os.open(f'/proc/{pid}/mem', os.O_RDWR)
        name = lib.encode() + b'\0'
        if wide:   # r15 r14 r13 r12 rbp rbx r11 r10 r9 r8 rax rcx rdx rsi rdi orig_rax rip cs eflags rsp ss ...
            r = list(struct.unpack('<27Q', regs[:216]))
            sp = (r[19] - 1024 - len(name)) & ~15
            os.pwrite(mem, name, sp)
            os.pwrite(mem, bytes(8), sp - 8)   # returning to address 0 stops the thread
            r[14], r[13], r[10], r[15], r[16], r[19] = sp, 2, 0, 2**64 - 1, dlopen, sp - 8
            new = struct.pack('<27Q', *r)
        else:   # ebx ecx edx esi edi ebp eax ds es fs gs orig_eax eip cs eflags esp ss
            r = list(struct.unpack('<17I', regs[:68]))
            sp = (r[15] - 1024 - len(name)) & ~15
            os.pwrite(mem, name, sp)
            os.pwrite(mem, struct.pack('<III', 0, sp, 2), sp - 20)
            r[11], r[12], r[15] = 0xffffffff, dlopen, sp - 20
            new = struct.pack('<17I', *r)
        setset(tid, PRSTATUS, new)
        sig, end = 0, time.monotonic() + 5
        while True:
            pt(CONT, tid, 0, sig)
            got, event = stopped(tid)
            now = getset(tid, PRSTATUS, 512)
            ip = struct.unpack_from('<Q', now, 128)[0] if wide else struct.unpack_from('<I', now, 48)[0]
            if got == signal.SIGSEGV and ip == 0:
                break
            if got in (signal.SIGSEGV, signal.SIGILL, signal.SIGBUS) or time.monotonic() > end:
                raise RuntimeError('loading the library failed')
            sig = 0 if event else got   # the game's own signals reach it
        ok = struct.unpack_from('<Q', now, 80)[0] if wide else struct.unpack_from('<I', now, 24)[0]
        setset(tid, XSTATE, fp)
        os.close(mem)
        if not ok:
            raise RuntimeError('the game refused the fast-forward library')
    finally:
        try:
            if regs:
                setset(tid, PRSTATUS, regs)   # also continues the wait it was in
            pt(DETACH, tid)
        except OSError:
            pass
    return 'loaded'


bad = 0
for p in map(int, sys.argv[2:]):
    try:
        print(p, load(p, sys.argv[1]))
    except (FileNotFoundError, ProcessLookupError):
        print(p, 'gone')
    except Exception as e:
        bad = 1
        print(f'{p}: {e}', file=sys.stderr)
sys.exit(bad)

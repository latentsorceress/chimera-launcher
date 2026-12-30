# Types the text on stdin into the focused window of an X server, as key presses.
# Usage: type-text.py DISPLAY [uinput]. With uinput, a virtual keyboard types into whatever window has
# the focus on the desktop, and the X server only tells which key gives which character.
# A line break is Enter, \b is Backspace, \v is End.
import ctypes as C, fcntl, os, struct, sys, time

X, T = C.CDLL('libX11.so.6'), C.CDLL('libXtst.so.6')
X.XOpenDisplay.restype = C.c_void_p
X.XOpenDisplay.argtypes = [C.c_char_p]
X.XKeysymToKeycode.argtypes, X.XKeysymToKeycode.restype = [C.c_void_p, C.c_ulong], C.c_ubyte
X.XkbKeycodeToKeysym.argtypes, X.XkbKeycodeToKeysym.restype = [C.c_void_p, C.c_ubyte, C.c_uint, C.c_uint], C.c_ulong
X.XDisplayKeycodes.argtypes = [C.c_void_p, C.POINTER(C.c_int), C.POINTER(C.c_int)]
X.XChangeKeyboardMapping.argtypes = [C.c_void_p, C.c_int, C.c_int, C.POINTER(C.c_ulong), C.c_int]
X.XSync.argtypes = [C.c_void_p, C.c_int]
T.XTestFakeKeyEvent.argtypes = [C.c_void_p, C.c_uint, C.c_int, C.c_ulong]

d = X.XOpenDisplay(sys.argv[1].encode())
if not d:
    sys.exit('the game window cannot be reached')
SPECIAL = {'\n': 0xff0d, '\b': 0xff08, '\v': 0xff57}
SHIFT = X.XKeysymToKeycode(d, 0xffe1)
HOLD = 0.03   # a game that looks at the keyboard once per frame must see every press


KBD = None
if len(sys.argv) > 2:
    KBD = os.open('/dev/uinput', os.O_WRONLY)
    fcntl.ioctl(KBD, 0x40045564, 1)
    for k in range(1, 128):
        fcntl.ioctl(KBD, 0x40045565, k)
    fcntl.ioctl(KBD, 0x405c5503, struct.pack('HHHH80sI', 3, 0x1209, 0x4e4b, 1, b'Nucleus keyboard', 0))
    fcntl.ioctl(KBD, 0x5501)
    time.sleep(0.7)   # until the desktop has noticed it
    if 'NL_TYPE_FILE' in os.environ:   # for tests: the keys go to a file, not to the desktop
        KBD = os.open(os.environ['NL_TYPE_FILE'], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)


def press(code, down, hold=HOLD):
    if KBD is not None:   # X numbers keys 8 higher than the kernel
        os.write(KBD, struct.pack('llHHi', 0, 0, 1, code - 8, down) + struct.pack('llHHi', 0, 0, 0, 0, 0))
        time.sleep(hold)
        return
    T.XTestFakeKeyEvent(d, code, down, 0)
    X.XSync(d, 0)
    time.sleep(hold)


def spare():
    lo, hi = C.c_int(), C.c_int()
    X.XDisplayKeycodes(d, C.byref(lo), C.byref(hi))
    return next(k for k in range(hi.value, lo.value, -1) if not any(X.XkbKeycodeToKeysym(d, k, 0, n) for n in range(4)))


for ch in sys.stdin.read():
    sym = SPECIAL.get(ch, ord(ch) if ord(ch) < 0x100 else 0x1000000 + ord(ch))
    code, shift = X.XKeysymToKeycode(d, sym), False
    if code and X.XkbKeycodeToKeysym(d, code, 0, 0) != sym:
        shift = X.XkbKeycodeToKeysym(d, code, 0, 1) == sym
    if not code or (not shift and X.XkbKeycodeToKeysym(d, code, 0, 0) != sym):
        if KBD is not None:
            continue   # a real keyboard has no key for it either
        code = spare()   # not on this keyboard layout: put it on an unused key
        X.XChangeKeyboardMapping(d, code, 1, C.byref(C.c_ulong(sym)), 1)
        X.XSync(d, 0)
        time.sleep(0.15)
    if shift:
        press(SHIFT, 1)
    hold = 0.012 if ch == '\b' else HOLD
    press(code, 1, hold)
    press(code, 0, hold)
    if shift:
        press(SHIFT, 0)

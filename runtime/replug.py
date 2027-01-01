# Gives a game that is running in its sandbox a controller that was disconnected and came back (lib/replug.js):
#   replug.py WINDOW GAME EVENT [JS]
# WINDOW: a process in the layer of the sandbox that has the controllers (gamescope), GAME: the one that reads them
# (winedevice.exe), EVENT and JS: the controller's names in /dev/input now. Says "ok" and then stays until the game
# ends: the sandbox keeps the dead device of before, and a new one cannot be put in from outside, but this process
# is in there with the new one open, and links to that.
import ctypes, fcntl, os, select, signal, sys, time

HOST = os.environ.get('NL_INPUT_DIR', '/dev/input')
if not hasattr(os, 'setns'): sys.exit('this needs Python 3.12 or newer')
window, game, names = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
libc = ctypes.CDLL(None, use_errno=True)
NEWNS, NS_GET_USERNS, DETACH, PRIVATE = 0x20000, 0xb701, 2, 0x44000   # PRIVATE: MS_REC | MS_PRIVATE
ns = lambda pid, kind: os.open(f'/proc/{pid}/ns/{kind}', os.O_RDONLY)
same = lambda a, b: os.fstat(a).st_ino == os.fstat(b).st_ino


# Takes the dead ones out, which the game hears. In a copy of the mounts of the layer that made them, where they can
# be unmounted; taking the file away then removes them from every layer.
def clear():
    mnt = ns(window, 'mnt'); folder = os.stat(f'/proc/{window}/root/dev/input')
    os.setns(fcntl.ioctl(mnt, NS_GET_USERNS), 0); os.setns(mnt, 0); os.unshare(NEWNS)
    libc.mount(None, b'/', None, PRIVATE, None)
    here = os.stat('/dev/input')
    if (here.st_dev, here.st_ino) != (folder.st_dev, folder.st_ino) or here.st_dev == host_dev: raise OSError('not the folder of a sandbox')
    for name in os.listdir('/dev/input'):
        f = f'/dev/input/{name}'
        if not os.path.islink(f): libc.umount2(f.encode(), DETACH)
        os.unlink(f)


def in_child(what):
    pid = os.fork()
    if pid: return os.waitpid(pid, 0)[1] == 0
    try: what()
    except OSError as e: print(e, file=sys.stderr, flush=True); os._exit(1)
    os._exit(0)


def stay(held, watch):
    libc.prctl(1, signal.SIGKILL, 0, 0, 0)   # PR_SET_PDEATHSIG
    me = os.readlink('/proc/self')
    # A game may only read through a process that has no more rights than itself.
    if libc.capset(ctypes.byref((ctypes.c_uint32 * 2)(0x20080522, 0)), ctypes.byref((ctypes.c_uint32 * 6)())): raise OSError('rights are still there')
    libc.prctl(4, 1, 0, 0, 0)   # PR_SET_DUMPABLE
    links = {name: f'/proc/{me}/fd/{fd}' for name, fd in held.items()}
    if not in_child(lambda: [os.close(os.open(x, os.O_RDONLY | os.O_NONBLOCK)) for x in links.values()]): raise OSError('the game cannot open it')
    for name, to in links.items(): os.symlink(to, f'/dev/input/{name}')
    print('ok', flush=True)
    p = select.poll(); p.register(watch, select.POLLIN); p.poll()


try:
    host_dev = os.stat(HOST).st_dev if HOST == '/dev/input' else -1
    held = {name: os.open(f'{HOST}/{name}', os.O_PATH) for name in names}
    watch = os.pidfd_open(game); pidns, user, mnt = (ns(game, k) for k in ('pid', 'user', 'mnt'))
    if not in_child(clear): sys.exit(1)
    time.sleep(1)
    outer = fcntl.ioctl(pidns, NS_GET_USERNS)
    if not same(outer, user): os.setns(outer, 0)
    os.setns(pidns, 0); os.setns(user, 0); os.setns(mnt, 0)
    child = os.fork()
    if not child:
        try: stay(held, watch)
        except OSError as e: print(e, file=sys.stderr, flush=True); os._exit(1)
        os._exit(0)
    sys.exit(1 if os.waitpid(child, 0)[1] else 0)
except FileNotFoundError: sys.exit('it is disconnected again, or the game ended')
except OSError as e: sys.exit(str(e))

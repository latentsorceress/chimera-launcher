# Sets how fast the clocks of a player's game run: speed.py FILE SPEED (see speed.c).
import mmap, os, struct, sys, time

fd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT, 0o600)
if os.fstat(fd).st_size < 4096:
    os.ftruncate(fd, 4096)
m = mmap.mmap(fd, 4096)
seq, old, real, shown = struct.unpack_from('<IIqq', m)
now = time.clock_gettime_ns(time.CLOCK_MONOTONIC)
ahead = shown + (now - real) * (old or 1) - now if real else 0
new = struct.pack('<Iqq', int(sys.argv[2]), now, now + ahead)
odd = (seq + 1) | 1
struct.pack_into('<I', m, 0, odd)   # readers wait while it is odd
m[4:24] = new
struct.pack_into('<I', m, 0, (odd + 1) & 0xffffffff)

// Fast-forward: loaded into Proton (LD_PRELOAD), it makes the clocks Windows programs see run N times
// as fast. Only Wine's own code gets the fast clock (ntdll.so and the wineserver), told by who calls:
// graphics drivers keep the real one, as their deadlines go straight to the kernel. Sound has its own part below.
// NL_SPEED_FILE names a small file that is shared by a player's processes and written by speed.py:
//   u32 seq (odd while being written), u32 speed, then real and shown time in ns at the last change.
// A game that Steam or Lutris started gets it while it runs (inject.py): then there is no such variable,
// the file is run.speed next to this library, and the calls of Wine's code are redirected one by one.
// The shown clock only ever runs ahead, by the same amount for every clock.
// Built without libc headers, so the 32-bit one needs no 32-bit development files.
typedef unsigned long uptr;
typedef long long i64;
typedef unsigned long long u64;
typedef unsigned int u32;
#define HIDDEN __attribute__((visibility("hidden")))
#define NEXT ((void *)-1l)
extern void *dlsym(void *, const char *);
extern int open(const char *, int, ...);
extern void *mmap(void *, uptr, int, int, int, long);
extern char *getenv(const char *);
extern int close(int);
extern int mprotect(void *, uptr, int);
extern int munmap(void *, uptr);
extern int setenv(const char *, const char *, int);
struct seg { u32 type;
#ifdef __x86_64__
  u32 flags; uptr off, addr, paddr, filesz, memsz, align; };
struct reloc { uptr at, info; long add; };
struct sym { u32 name; unsigned char info, other; unsigned short shndx; uptr value, size; };
#define SYM(i) ((i) >> 32)
#define TYPE(i) ((u32)(i))
#define RELOCS 7    // DT_RELA, DT_RELASZ
#define RELOCSZ 8
#else
  uptr off, addr, paddr, filesz, memsz; u32 flags, align; };
struct reloc { uptr at, info; };
struct sym { u32 name; uptr value, size; unsigned char info, other; unsigned short shndx; };
#define SYM(i) ((i) >> 8)
#define TYPE(i) ((i) & 255)
#define RELOCS 17   // DT_REL, DT_RELSZ
#define RELOCSZ 18
#endif
struct module { uptr base; const char *name; const struct seg *segs; unsigned short n; };
extern int dl_iterate_phdr(int (*)(struct module *, uptr, void *), void *);
struct dl { const char *file; void *base; const char *sym; void *addr; };
extern int dladdr(const void *, struct dl *);

// The function this library stands in front of. For a library that is loaded later, the next one can be
// its own, and the first one is the system's.
static void *real(const char *name) {
  struct dl me, it; void *p = dlsym(NEXT, name);
  if (p && dladdr((const void *)real, &me) && dladdr(p, &it) && it.base != me.base) return p;
  return dlsym(0, name);
}

struct shared { volatile u32 seq, speed; volatile i64 real, shown; };
static const struct shared *S;

#ifdef __x86_64__
struct ts { i64 s, n; };          // struct timespec
#define CLOCK "clock_gettime"
#define SYS_futex 202
#else
struct ts { i64 s; int n, pad; }; // struct timespec64 on i386
#define CLOCK "__clock_gettime64"
#define SYS_futex 240
#define SYS_futex64 422
#endif
struct tv { i64 s, us; };
#define G 1000000000ll

static i64 idiv(i64 a, u32 b) {   // no libgcc for 64-bit division on i386
#ifdef __x86_64__
  return a / (i64)b;
#else
  int neg = a < 0; u64 n = neg ? -(u64)a : (u64)a, q; u32 hi = (u32)(n >> 32), lo = (u32)n, r = hi % b, ql;
  q = (u64)(hi / b) << 32;
  __asm__("divl %4" : "=a"(ql), "=d"(r) : "0"(lo), "1"(r), "rm"(b));
  q |= ql; return neg ? -(i64)q : (i64)q;
#endif
}
static u32 rem_g(i64 a) { return (u32)(a - idiv(a, 1000000000u) * G); }

typedef int (*clock_fn)(int, struct ts *);
static clock_fn real_clock;
static i64 mono(void) { struct ts t; if (!real_clock) real_clock = (clock_fn)real(CLOCK); real_clock(1, &t); return t.s * G + t.n; }

// How far the shown clock is ahead now, and the speed.
static i64 ahead(u32 *speed) {
  u32 seq, k; i64 r, s;
  do { while ((seq = S->seq) & 1); __sync_synchronize(); k = S->speed; r = S->real; s = S->shown; __sync_synchronize(); } while (S->seq != seq);
  if (!k) k = 1;
  if (speed) *speed = k;
  if (!r) return 0;
  i64 now = mono(), d = now - r; if (d < 0) d = 0;
  return s + d * k - now;
}

struct range { volatile uptr lo, hi; };
static int from(const void *caller, struct range *seen, const char *const *w) {
  uptr a = (uptr)caller; struct dl i;
  if (seen->hi && a >= seen->lo && a < seen->hi) return 1;
  if (!dladdr(caller, &i) || !i.file) return 0;
  const char *n = i.file; for (const char *p = n; *p; p++) if (*p == '/') n = p + 1;
  for (int k = 0; w[k]; k++) { int j = 0; while (w[k][j] && w[k][j] == n[j]) j++; if (!w[k][j] && !n[j]) { seen->hi = 0; __sync_synchronize(); seen->lo = (uptr)i.base; __sync_synchronize(); seen->hi = a + 1; return 1; } }
  return 0;
}
static int is_wine(const void *caller) { static struct range r; static const char *const w[] = { "ntdll.so", "wineserver", 0 }; return from(caller, &r, w); }
static int is_sound(const void *caller) { static struct range r; static const char *const w[] = { "winepulse.so", 0 }; return from(caller, &r, w); }
#define MINE (S && is_wine(__builtin_return_address(0)))

static int shown_clock(int id, struct ts *t, int mine) {
  if (!real_clock) real_clock = (clock_fn)real(CLOCK);
  int r = real_clock(id, t);
  // Not the CPU time clocks.
  if (r || !mine || id == 2 || id == 3 || id < 0) return r;
  i64 ns = t->s * G + t->n + ahead(0);
  t->s = idiv(ns, 1000000000u); t->n = rem_g(ns);
  return 0;
}
#ifdef __x86_64__
int clock_gettime(int id, struct ts *t) { return shown_clock(id, t, MINE); }
int gettimeofday(struct tv *t, void *z) { (void)z; struct ts x; int r = shown_clock(0, &x, MINE); if (t) { t->s = x.s; t->us = x.n / 1000; } return r; }
#else
int __clock_gettime64(int id, struct ts *t) { return shown_clock(id, t, MINE); }
int __gettimeofday64(struct tv *t, void *z) { (void)z; struct ts x; int r = shown_clock(0, &x, MINE); if (t) { t->s = x.s; t->us = x.n / 1000; } return r; }
#endif

// ---- waits: their lengths and deadlines are in shown time, the kernel wants real time
static void catch_up(void);
static u32 speed_now(void) { u32 k = 1; if (S) { catch_up(); ahead(&k); } return k; }
int usleep(u32 us) { static int (*f)(u32); if (!f) f = real("usleep"); return f(MINE ? us / speed_now() : us); }
int poll(void *p, uptr n, int ms) { static int (*f)(void *, uptr, int); if (!f) f = real("poll"); if (ms > 0 && MINE) ms = (ms + (int)speed_now() - 1) / (int)speed_now(); return f(p, n, ms); }
#ifdef __x86_64__
int epoll_wait(int e, void *v, int n, int ms) { static int (*f)(int, void *, int, int); if (!f) f = real("epoll_wait"); if (ms > 0 && MINE) ms = (ms + (int)speed_now() - 1) / (int)speed_now(); return f(e, v, n, ms); }
int epoll_pwait2(int e, void *v, int n, const struct ts *t, const void *m) {
  static int (*f)(int, void *, int, const struct ts *, const void *); if (!f) f = real("epoll_pwait2");
  struct ts x; if (t && MINE) { i64 ns = idiv(t->s * G + t->n, speed_now()); x.s = idiv(ns, 1000000000u); x.n = rem_g(ns); t = &x; }
  return f(e, v, n, t, m);
}
int select(int n, void *r, void *w, void *e, struct tv *t) {
  static int (*f)(int, void *, void *, void *, struct tv *); if (!f) f = real("select");
#else
int __select64(int n, void *r, void *w, void *e, struct tv *t) {
  static int (*f)(int, void *, void *, void *, struct tv *); if (!f) f = real("__select64");
#endif
  struct tv x; if (t && MINE) { i64 us = idiv(t->s * 1000000 + t->us, speed_now()); x.s = idiv(us, 1000000u); x.us = us - x.s * 1000000; t = &x; }
  return f(n, r, w, e, t);
}

int ppoll(void *p, uptr n, const void *t, const void *m) {
  static int (*f)(void *, uptr, const void *, const void *); if (!f) f = real("ppoll");
  long x[2]; const long *o = t; if (t && MINE) { i64 ns = idiv(o[0] * G + o[1], speed_now()); x[0] = (long)idiv(ns, 1000000000u); x[1] = (long)rem_g(ns); t = x; }
  return f(p, n, t, m);
}
#ifndef __x86_64__   // Proton 10 and older: 32-bit times
int clock_gettime(int id, int *t) { struct ts x; int r = shown_clock(id, &x, MINE); if (!r) { t[0] = (int)x.s; t[1] = x.n; } return r; }
int gettimeofday(int *t, void *z) { (void)z; struct ts x; int r = shown_clock(0, &x, MINE); if (!r && t) { t[0] = (int)x.s; t[1] = x.n / 1000; } return r; }
int select(int n, void *r, void *w, void *e, int *t) {
  static int (*f)(int, void *, void *, void *, int *); if (!f) f = real("select");
  int x[2]; if (t && MINE) { i64 us = idiv(t[0] * 1000000ll + t[1], speed_now()); x[0] = (int)idiv(us, 1000000u); x[1] = (int)(us - x[0] * 1000000ll); t = x; }
  return f(n, r, w, e, t);
}
#endif

static i64 to_real(i64 deadline) {   // a deadline on a shown clock -> on the real one
  u32 k; i64 a = ahead(&k), now = mono(), left = deadline - (now + a);
  return left <= 0 ? now : now + idiv(left, k);
}
// ntsync (Wine's own waits): struct ntsync_wait_args starts with the deadline.
// Wine opens its sound driver so that it finds libpulse before this library. So its calls are redirected
// (redirect), when the speed changes: by then it is loaded.
static int redirect(struct module *m, uptr size, void *count);
#ifdef __x86_64__
// Newer Protons read the processor's own counter for QueryPerformanceCounter and timeGetTime, without
// asking the system. The Windows function is then sent back through the system call, whose clock is the
// shown one. It starts with an 8-byte instruction that does nothing and is there to be replaced like this.
extern long read(int, void *, uptr);
#define U16(p) (*(const unsigned short *)(p))
#define U32(p) (*(const u32 *)(p))
static uptr pe_export(uptr b, const char *name) {
  u32 dir = U32(b + U32(b + 60) + 24 + 112); if (!dir) return 0;
  uptr e = b + dir; u32 n = U32(e + 24);
  for (u32 i = 0; i < n; i++) { const char *x = (const char *)(b + U32(b + U32(e + 32) + 4 * i)); int j = 0; while (x[j] && x[j] == name[j]) j++; if (!x[j] && !name[j]) return b + U32(b + U32(e + 28) + 4 * U16(b + U32(e + 36) + 2 * i)); }
  return 0;
}
// Where the 64-bit ntdll.dll is: the start of its first mapping.
static uptr find_dll(void) {
  static const char want[] = "x86_64-windows/ntdll.dll"; const int len = sizeof want - 1;
  static char buf[4096]; char tail[sizeof want]; int fd = open("/proc/self/maps", 0x80000), have = 0; long n; uptr addr = 0, found = 0; int start = 1;
  if (fd < 0) return 0;
  while (!found && (n = read(fd, buf, sizeof buf)) > 0) for (long i = 0; i < n && !found; i++) {
    char c = buf[i];
    if (c == '\n') { int k = have == len; for (int j = 0; k && j < len; j++) k = tail[j] == want[j]; if (k) found = addr; addr = 0; start = 1; have = 0; continue; }
    if (start) { int d = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1; if (d < 0) start = 0; else addr = addr << 4 | (uptr)d; }
    if (have == len) { for (int j = 1; j < len; j++) tail[j - 1] = tail[j]; tail[len - 1] = c; } else tail[have++] = c;
  }
  close(fd); return found;
}
static void fast_counter(void) {
  static u32 tried; if (__atomic_exchange_n(&tried, 1, __ATOMIC_SEQ_CST)) return;
  uptr b = find_dll(); if (!b || U16(b) != 0x5a4d) return;
  uptr f = pe_export(b, "RtlQueryPerformanceCounter"), nt = pe_export(b, "NtQueryPerformanceCounter");
  if (!f || !nt || (f & 7) || *(const u64 *)f != 0x0000000024a48d48ull) return;   // lea 0(%rsp),%rsp
  int counter = 0; const unsigned char *c = (const unsigned char *)f;
  for (int i = 8; i < 0x400 && !counter; i++) counter = c[i] == 0x0f && (c[i + 1] == 0x31 || (c[i + 1] == 0x01 && c[i + 2] == 0xf9));   // rdtsc, rdtscp
  if (!counter) return;
  unsigned char *p = 0;   // within reach of a short jump; never on top of something else
  for (uptr k = 1; k < 4096 && !p; k++) { uptr at = b - k * 0x10000; void *m = mmap((void *)at, 4096, 3, 0x100022, -1, 0); if (m == (void *)at) p = m; else if (m != (void *)-1l) munmap(m, 4096); }
  if (!p) return;
  static const unsigned char stub[] = { 0x48, 0x83, 0xec, 0x28, 0x31, 0xd2, 0xff, 0x15, 10, 0, 0, 0, 0xb8, 1, 0, 0, 0, 0x48, 0x83, 0xc4, 0x28, 0xc3 };   // NtQueryPerformanceCounter(counter, NULL); return 1
  for (uptr i = 0; i < sizeof stub; i++) p[i] = stub[i];
  *(volatile uptr *)(p + 22) = nt;
  if (mprotect(p, 4096, 5)) return;
  uptr page = f & ~4095ul; if (mprotect((void *)page, 4096, 7)) return;
  u32 rel = (u32)((uptr)p - (f + 5));
  __atomic_store_n((u64 *)f, 0xe9ull | (u64)rel << 8 | 0x909090ull << 40, __ATOMIC_SEQ_CST);
  mprotect((void *)page, 4096, 5);
}
#endif
static void catch_up(void) {
  static volatile u32 done; u32 now = S->seq; int n = 0;
  if (now == done || S->speed < 2) return;
  done = now; dl_iterate_phdr(redirect, &n);
#ifdef __x86_64__
  fast_counter();
#endif
}
static int wait_ioctl(int (*f)(int, uptr, void *), int fd, uptr req, void *arg, int mine) {
  if (mine) catch_up();
  if (mine && ((req >> 8) & 0xff) == 'N' && ((req & 0xff) == 0x82 || (req & 0xff) == 0x83)) {
    struct wait { u64 timeout, objs; u32 count, index, flags, owner, alert, pad; } *a = arg;
    if (a->timeout != ~0ull) {
      u64 old = a->timeout; int r;
      if (a->flags & 1) { struct ts t; real_clock(0, &t); i64 wall = t.s * G + t.n - mono(); a->timeout = to_real((i64)old - wall) + wall; }
      else a->timeout = to_real((i64)old);
      r = f(fd, req, arg); a->timeout = old; return r;
    }
  }
  return f(fd, req, arg);
}
int ioctl(int fd, uptr req, void *arg) { static int (*f)(int, uptr, void *); if (!f) f = real("ioctl"); return wait_ioctl(f, fd, req, arg, MINE); }
#ifndef __x86_64__   // what 32-bit programs with 64-bit times call
int __ioctl_time64(int fd, uptr req, void *arg) { static int (*f)(int, uptr, void *); if (!f) f = real("__ioctl_time64"); return wait_ioctl(f, fd, req, arg, MINE); }
#endif
// fsync and WaitOnAddress. FUTEX_WAIT has a length, FUTEX_WAIT_BITSET and futex_waitv a deadline.
long syscall(long nr, long a, long b, long c, long d, long e, long g) {
  static long (*f)(long, long, long, long, long, long, long); if (!f) f = real("syscall");
  if (MINE) catch_up();
#ifdef __x86_64__
  if (S && (nr == SYS_futex || nr == 449) && d && is_wine(__builtin_return_address(0))) {
    struct ts x, *t = (struct ts *)d; i64 ns = t->s * G + t->n; int op = (int)b & 127;
    if (nr == SYS_futex && op != 0 && op != 9) return f(nr, a, b, c, d, e, g);
    if (nr == SYS_futex && op == 0) ns = idiv(ns, speed_now());
    else if (nr == 449 ? e == 1 : !((int)b & 256)) ns = to_real(ns);
    else return f(nr, a, b, c, d, e, g);
    x.s = idiv(ns, 1000000000u); x.n = rem_g(ns);
    return f(nr, a, b, c, (long)&x, e, g);
  }
#else
  if (S && (nr == SYS_futex64 || nr == SYS_futex) && d && ((int)b & 127) == 0 && is_wine(__builtin_return_address(0))) {
    if (nr == SYS_futex64) { struct ts x, *t = (struct ts *)d; i64 ns = idiv(t->s * G + t->n, speed_now()); x.s = idiv(ns, 1000000000u); x.n = rem_g(ns); x.pad = 0; return f(nr, a, b, c, (long)&x, e, g); }
    int x[2], *t = (int *)d; i64 ns = idiv(t[0] * G + t[1], speed_now()); x[0] = (int)idiv(ns, 1000000000u); x[1] = (int)rem_g(ns); return f(nr, a, b, c, (long)x, e, g);
  }
  if (S && nr == 449 && d && e == 1 && is_wine(__builtin_return_address(0))) {
    struct ts x, *t = (struct ts *)d; i64 ns = to_real(t->s * G + t->n); x.s = idiv(ns, 1000000000u); x.n = rem_g(ns); x.pad = 0; return f(nr, a, b, c, (long)&x, e, g);
  }
#endif
  return f(nr, a, b, c, d, e, g);
}

// ---- sound: scenes wait for the end of what is said, so it has to go as fast. Wine's sound driver moves a
// game's sound on by one period at a time, with a timer of libpulse. That timer gets the shown clock, and
// only every Nth sample is played.
// Only the driver's own calls get here, through redirect(): who called can't be told from the return address,
// as the driver ends some of its functions with a jump to these.
extern void *dlopen(const char *, int);
static void *pulse(const char *name) { static void *h; if (!h) h = dlopen("libpulse.so.0", 5); return h ? dlsym(h, name) : 0; }   // 5: only if it is loaded
static u64 sound_rtclock_now(void) { static u64 (*f)(void); if (!f) f = pulse("pa_rtclock_now"); u64 t = f(); return t + (u64)idiv(ahead(0), 1000); }
static void *sound_context_rttime_new(void *c, u64 us, void *cb, void *user) { static void *(*f)(void *, u64, void *, void *); if (!f) f = pulse("pa_context_rttime_new"); return f(c, (u64)idiv(to_real((i64)us * 1000), 1000), cb, user); }
static void sound_context_rttime_restart(void *c, void *e, u64 us) { static void (*f)(void *, void *, u64); if (!f) f = pulse("pa_context_rttime_restart"); f(c, e, (u64)idiv(to_real((i64)us * 1000), 1000)); }
static int sound_stream_get_time(void *s, u64 *us) { static int (*f)(void *, u64 *); if (!f) f = pulse("pa_stream_get_time"); int r = f(s, us); if (!r && us) *us += (u64)idiv(ahead(0), 1000); return r; }
static int sound_stream_write(void *s, const void *data, uptr n, void *done, i64 offset, int seek) {
  static int (*f)(void *, const void *, uptr, void *, i64, int); static const void *(*spec)(void *); static uptr (*size)(const void *);
  if (!f) { spec = pulse("pa_stream_get_sample_spec"); size = pulse("pa_frame_size"); f = pulse("pa_stream_write"); }
  u32 k = !done && !offset && !seek ? speed_now() : 1; const void *ss = k > 1 && spec && size ? spec(s) : 0; uptr frame = ss ? size(ss) : 0;
  if (!frame || frame > 256) return f(s, data, n, done, offset, seek);
  char out[4096]; const char *in = data; uptr have = 0;
  for (uptr at = 0; at + frame <= n; at += frame * k) {
    for (uptr b = 0; b < frame; b++) out[have++] = in[at + b];
    if (have + frame > sizeof out) { int r = f(s, out, have, 0, 0, 0); if (r) return r; have = 0; }
  }
  return have ? f(s, out, have, 0, 0, 0) : 0;
}

// ---- loading
static const struct { const char *name; void *to; } HOOKS[] = {
#define H(f) { #f, (void *)f }
  H(clock_gettime), H(gettimeofday), H(usleep), H(poll), H(ppoll), H(select), H(ioctl), H(syscall),
#ifdef __x86_64__
  H(epoll_wait), H(epoll_pwait2),
#else
  H(__clock_gettime64), H(__gettimeofday64), H(__select64), H(__ioctl_time64),
#endif
#define P(f) { "pa_" #f, (void *)sound_##f }
  P(rtclock_now), P(context_rttime_new), P(context_rttime_restart), P(stream_get_time), P(stream_write),
};
static int same(const char *a, const char *b) { while (*a && *a == *b) a++, b++; return *a == *b; }
static int redirect(struct module *m, uptr size, void *count) {
  const uptr *d = 0; (void)size;
  for (int i = 0; i < m->n; i++) if (m->segs[i].type == 2) d = (const uptr *)(m->base + m->segs[i].addr);
  int sound = d && is_sound((const void *)d);
  if (!d || (!sound && !is_wine((const void *)d))) return 0;
  uptr v[38] = { 0 };
  for (; d[0]; d += 2) if (d[0] < 38) v[d[0]] = d[1];
#define AT(x) ((x) < m->base ? (x) + m->base : (x))   // glibc turns these into addresses on some systems
  const struct sym *syms = (const struct sym *)AT(v[6]); const char *names = (const char *)AT(v[5]);
  const uptr list[2][2] = { { v[23], v[2] }, { v[RELOCS], v[RELOCSZ] } };
  for (int l = 0; l < 2; l++) {
    if (!list[l][0]) continue;
    const struct reloc *r = (const struct reloc *)AT(list[l][0]);
    for (uptr k = 0; k < list[l][1] / sizeof *r; k++) {
      if (TYPE(r[k].info) != 6 && TYPE(r[k].info) != 7) continue;
      const char *n = names + syms[SYM(r[k].info)].name;
      for (uptr h = 0; h < sizeof HOOKS / sizeof *HOOKS; h++) if (same(n, HOOKS[h].name) && sound == (n[0] == 'p' && n[1] == 'a')) {
        void **slot = (void **)(m->base + r[k].at); uptr page = (uptr)slot & ~4095ul;
        if (mprotect((void *)page, 4096, 3)) break;   // left writable: others may share the page
        __atomic_store_n(slot, HOOKS[h].to, __ATOMIC_SEQ_CST); ++*(int *)count;
      }
    }
  }
  return 0;
}
__attribute__((constructor)) static void start(void) {
  static char file[4096]; const char *f = getenv("NL_SPEED_FILE"); int fd, count = 0; struct dl me; uptr n = 0, slash = 0;
  real_clock = (clock_fn)real(CLOCK);
  int live = !f;
  if (live) {
    if (!dladdr((const void *)start, &me)) return;
    for (; me.file[n] && n < 4000; n++) { file[n] = me.file[n]; if (file[n] == '/') slash = n + 1; }
    const char *t = "run.speed"; for (n = slash; (file[n] = *t); n++, t++);
    f = file;
  }
  if ((fd = open(f, 02000000)) < 0) return;
  void *p = mmap(0, 4096, 1, 1, fd, 0); close(fd);
  if (p == (void *)-1l) return;
  S = p;
  if (!live) return;
  dl_iterate_phdr(redirect, &count);
  // Programs that it starts from now on.
  setenv("NL_SPEED_FILE", f, 1);
  const char *old = getenv("LD_PRELOAD"); static char pre[4096]; n = 0;
  const char *libs[] = { "speed64.so", "speed32.so" };
  for (int l = 0; l < 2; l++) { for (uptr i = 0; i < slash; i++) pre[n++] = me.file[i]; for (const char *t = libs[l]; *t; t++) pre[n++] = *t; pre[n++] = ':'; if (n > 2000) return; }
  if (old) for (; *old && n < 4090; old++) pre[n++] = *old; else n--;
  pre[n] = 0; setenv("LD_PRELOAD", pre, 1);
}

/* Linux-only clock for the local receipt benchmark. workerd writes tagged
 * console lines synchronously. Sample the emitting thread at that boundary.
 * Normal workers, the benchmark client and deployed bundles do not load this.
 * Build with: cc -O2 -shared -fPIC receipt-cpu-clock.c -o receipt-clock.so */
#define _GNU_SOURCE
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

static long long ns(clockid_t clock) {
  struct timespec value;
  clock_gettime(clock, &value);
  return (long long)value.tv_sec * 1000000000 + value.tv_nsec;
}

/* workerd's STDOUT console path uses fprintf(stream, "%s\n", line).
 * Forward unrelated formats directly to libc without inspecting their data. */
int fprintf(FILE *stream, const char *format, ...) {
  static const char prefix[] = "@@receipt-phase/";
  va_list args;
  va_start(args, format);
  if ((stream == stdout || stream == stderr) && strcmp(format, "%s\n") == 0) {
    va_list probe;
    va_copy(probe, args);
    const char *line = va_arg(probe, const char *);
    va_end(probe);
    if (line && strncmp(line, prefix, sizeof(prefix) - 1) == 0) {
      const char *name = line + sizeof(prefix) - 1;
      const long long thread = ns(CLOCK_THREAD_CPUTIME_ID), process = ns(CLOCK_PROCESS_CPUTIME_ID);
      char out[192];
      const int count = snprintf(out, sizeof(out), "@@receipt-clock %.56s %ld %lld %lld\n",
                                 name, syscall(SYS_gettid), thread, process);
      syscall(SYS_write, STDERR_FILENO, out, (size_t)count);
      va_end(args);
      return (int)strlen(line) + 1;
    }
  }
  int count = vfprintf(stream, format, args);
  va_end(args);
  return count;
}

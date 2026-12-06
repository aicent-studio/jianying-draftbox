#include <windows.h>
#include <stdint.h>
#include <stdlib.h>

/* MSVC /GS stack security cookie used by WebView2LoaderStatic.lib */
uintptr_t __security_cookie = (uintptr_t)0x00002B992DDFA232ULL;

void __cdecl __security_check_cookie(uintptr_t cookie) {
    (void)cookie;
}

/* MSVC C++11 thread-safe static initialization (.tls symbol matching IMAGE_REL_AMD64_SECREL) */
__thread int32_t _Init_thread_epoch = (int32_t)0x80000000; /* INT32_MIN */

static SRWLOCK g_init_lock = SRWLOCK_INIT;
static CONDITION_VARIABLE g_init_cv = CONDITION_VARIABLE_INIT;

void __cdecl _Init_thread_header(int32_t *pOnce) {
    AcquireSRWLockExclusive(&g_init_lock);
    for (;;) {
        if (*pOnce == 0) {
            *pOnce = -1;
            break;
        }
        if (*pOnce == -1) {
            SleepConditionVariableSRW(&g_init_cv, &g_init_lock, INFINITE, 0);
        } else {
            break;
        }
    }
    ReleaseSRWLockExclusive(&g_init_lock);
}

void __cdecl _Init_thread_footer(int32_t *pOnce) {
    AcquireSRWLockExclusive(&g_init_lock);
    *pOnce = (int32_t)0x80000000; /* <= every thread's _Init_thread_epoch */
    WakeAllConditionVariable(&g_init_cv);
    ReleaseSRWLockExclusive(&g_init_lock);
}

/* MSVC C++ heap operators used by WebView2LoaderStatic.lib */
const unsigned char std_nothrow_val __asm__("?nothrow@std@@3Unothrow_t@1@B") = 0;

void *__cdecl msvc_op_new_array(size_t n) __asm__("??_U@YAPEAX_K@Z");
void *__cdecl msvc_op_new_array(size_t n) {
    return HeapAlloc(GetProcessHeap(), 0, n ? n : 1);
}

void __cdecl msvc_op_delete_array(void *p) __asm__("??_V@YAXPEAX@Z");
void __cdecl msvc_op_delete_array(void *p) {
    if (p) {
        HeapFree(GetProcessHeap(), 0, p);
    }
}

void *__cdecl msvc_op_new_nothrow(size_t n, const void *tag) __asm__("??2@YAPEAX_KAEBUnothrow_t@std@@@Z");
void *__cdecl msvc_op_new_nothrow(size_t n, const void *tag) {
    (void)tag;
    return HeapAlloc(GetProcessHeap(), 0, n ? n : 1);
}

void __cdecl msvc_op_delete_sized(void *p, size_t sz) __asm__("??3@YAXPEAX_K@Z");
void __cdecl msvc_op_delete_sized(void *p, size_t sz) {
    (void)sz;
    if (p) {
        HeapFree(GetProcessHeap(), 0, p);
    }
}

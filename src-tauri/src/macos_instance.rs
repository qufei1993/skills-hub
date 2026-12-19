//! macOS can keep a previous login's process alive after its window server
//! connection is gone. Only hand off to a window in our own login session.

use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::ptr::{self, NonNull};
use std::rc::Rc;

use objc2_core_foundation::{
    kCFMessagePortSuccess, kCFRunLoopCommonModes, kCFRunLoopDefaultMode, CFData, CFMessagePort,
    CFMessagePortContext, CFRetained, CFRunLoop, CFRunLoopSource, CFString,
};
use objc2_security::{callerSecuritySession, errSessionSuccess, noSecuritySession, SessionGetInfo};
use tauri::Manager;

const SHOW: i32 = 1;
const ACK: &[u8] = b"shown";

pub(super) enum Launch {
    Restored,
    Start(Option<Listener>),
}

fn login_session() -> Option<u32> {
    let mut session = noSecuritySession;
    // SAFETY: the session output is writable and the optional attributes are unused.
    let status = unsafe { SessionGetInfo(callerSecuritySession, &mut session, ptr::null_mut()) };
    (status == errSessionSuccess && session != noSecuritySession).then_some(session)
}

pub(super) fn launch(app: &tauri::AppHandle) -> Launch {
    let handle = app.clone();
    claim(&app.config().identifier, login_session(), move || {
        if let Err(error) = handle.show() {
            log::warn!("could not unhide application: {error}");
            return false;
        }
        if let Err(error) = crate::window_lifecycle::show_main_window(&handle) {
            log::warn!("second launch could not restore window: {error:#}");
            return false;
        }
        handle.get_webview_window("main").is_some_and(|window| {
            matches!(window.is_visible(), Ok(true)) && matches!(window.is_minimized(), Ok(false))
        })
    })
}

fn claim(identifier: &str, session: Option<u32>, restore: impl Fn() -> bool + 'static) -> Launch {
    let Some(session) = session else {
        eprintln!("Could not identify the macOS login session. Opening a new window.");
        return Launch::Start(None);
    };
    let name = CFString::from_str(&format!("{identifier}.reopen.{session}"));
    // Registration is atomic across competing launches. No files or process
    // IDs survive an exit, and a failed handoff must never swallow a launch.
    if let Some(listener) = Listener::register(&name, restore) {
        return Launch::Start(Some(listener));
    }
    if CFMessagePort::new_remote(None, Some(&name)).is_some_and(|port| request_show(&port)) {
        return Launch::Restored;
    }
    eprintln!("Could not confirm that the existing window was restored. Opening a new window.");
    Launch::Start(None)
}

fn request_show(port: &CFMessagePort) -> bool {
    let mut reply = ptr::null();
    // SAFETY: the reply is an owned CFData reference on success. A non-null
    // reply mode requests a bounded round trip, not just successful delivery.
    let status =
        unsafe { port.send_request(SHOW, None, 0.5, 3.0, kCFRunLoopDefaultMode, &mut reply) };
    let Some(reply) = NonNull::new(reply.cast_mut()) else {
        return false;
    };
    // SAFETY: CFMessagePortSendRequest transfers ownership of the returned data.
    let reply = unsafe { CFRetained::from_raw(reply) };
    status == kCFMessagePortSuccess && reply.len() == ACK.len() && reply.to_vec() == ACK
}

struct Restore(Box<dyn Fn() -> bool>);

pub(super) struct Listener {
    port: CFRetained<CFMessagePort>,
    source: CFRetained<CFRunLoopSource>,
    // The context borrows this stable allocation until the port is invalidated.
    _restore: Rc<Restore>,
}

impl Listener {
    fn register(name: &CFString, restore: impl Fn() -> bool + 'static) -> Option<Self> {
        let restore = Rc::new(Restore(Box::new(restore)));
        let mut context = CFMessagePortContext {
            version: 0,
            info: Rc::as_ptr(&restore).cast_mut().cast(),
            retain: None,
            release: None,
            copyDescription: None,
        };
        let mut unused = 0;
        // SAFETY: CF copies the context. Only the app run loop invokes the
        // callback and Listener invalidates its source before freeing restore.
        let port = unsafe {
            CFMessagePort::new_local(None, Some(name), Some(receive), &mut context, &mut unused)
        }?;
        if unused != 0 {
            return None;
        }
        let Some(source) = CFMessagePort::new_run_loop_source(None, Some(&port), 0) else {
            port.invalidate();
            return None;
        };
        Some(Self {
            port,
            source,
            _restore: restore,
        })
    }

    /// Wait for Tauri's Ready event so a concurrent launch sees the main window.
    pub(super) fn listen(&self) {
        if let Some(run_loop) = CFRunLoop::current() {
            // SAFETY: a system-provided constant available on all supported macOS versions.
            run_loop.add_source(Some(&self.source), unsafe { kCFRunLoopCommonModes });
        }
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.source.invalidate();
        self.port.invalidate();
    }
}

unsafe extern "C-unwind" fn receive(
    _port: *mut CFMessagePort,
    message: i32,
    _data: *const CFData,
    info: *mut c_void,
) -> *const CFData {
    if message != SHOW || info.is_null() {
        return ptr::null();
    }
    // SAFETY: Listener owns the context for the lifetime of this run-loop source.
    let restore = unsafe { &*info.cast::<Restore>() };
    catch_unwind(AssertUnwindSafe(|| {
        if (restore.0)() {
            // Core Foundation releases the returned data after sending it.
            CFRetained::into_raw(CFData::from_bytes(ACK))
                .as_ptr()
                .cast_const()
        } else {
            ptr::null()
        }
    }))
    .unwrap_or(ptr::null())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    const CHILD: &str = "SKILLS_HUB_TEST_REOPEN_ID";

    // A separate process exercises real port registration and replies. Core
    // Foundation may return the existing port for a same-process registration.
    fn second_launch(identifier: &str, expected: &str) {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "macos_instance::tests::login_session_handoff",
                "--nocapture",
            ])
            .env(CHILD, identifier)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(15);
        while child.try_wait().unwrap().is_none() {
            if Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                panic!("secondary launch did not finish");
            }
            // SAFETY: this system constant is valid on macOS.
            CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, 0.05, true);
        }
        let output = child.wait_with_output().unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && stdout.contains(&format!("launch={expected}")),
            "expected {expected}, got {stdout}\n{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn login_session_handoff() {
        if let Ok(id) = std::env::var(CHILD) {
            let result = match claim(&id, login_session(), || false) {
                Launch::Restored => "restored",
                Launch::Start(Some(_)) => "primary",
                Launch::Start(None) => "fallback",
            };
            println!("launch={result}");
            return;
        }

        let id = format!("com.skillshub.test.{}", uuid::Uuid::new_v4());
        let session = login_session().expect("macOS login session");
        let count = Rc::new(Cell::new(0));
        let record = count.clone();
        let Launch::Start(Some(old)) = claim(&id, Some(session + 1), move || {
            record.set(record.get() + 1);
            true
        }) else {
            panic!("could not simulate the previous login");
        };
        old.listen();
        second_launch(&id, "primary");
        assert_eq!(count.get(), 0, "the old login must never receive a reopen");

        let restored = Rc::new(Cell::new(true));
        let visible = restored.clone();
        let record = count.clone();
        let Launch::Start(Some(current)) = claim(&id, Some(session), move || {
            record.set(record.get() + 1);
            visible.get()
        }) else {
            panic!("current login must claim its own port");
        };
        current.listen();
        second_launch(&id, "restored");
        assert_eq!(count.get(), 1);
        restored.set(false);
        second_launch(&id, "fallback");
        assert_eq!(count.get(), 2);
        drop(current);
        second_launch(&id, "primary");
    }

    #[test]
    fn unresponsive_owner_and_unknown_session_do_not_suppress_startup() {
        let id = format!("com.skillshub.test.{}", uuid::Uuid::new_v4());
        assert!(matches!(claim(&id, None, || true), Launch::Start(None)));
        let Launch::Start(Some(_unresponsive)) = claim(&id, login_session(), || true) else {
            panic!("could not register unresponsive instance");
        };
        // No run-loop source is scheduled. The request must time out.
        second_launch(&id, "fallback");
    }
}

fn signal(pid: u32, sig: i32) -> bool {
    // Never let a zero, negative or init pid through: kill() gives those special meanings.
    match i32::try_from(pid) {
        Ok(p) if p > 1 => unsafe { libc::kill(p, sig) == 0 },
        _ => false,
    }
}
pub fn pause(pid: u32) -> bool {
    signal(pid, libc::SIGSTOP)
}
pub fn resume(pid: u32) -> bool {
    signal(pid, libc::SIGCONT)
}
pub fn terminate(pid: u32) -> bool {
    signal(pid, libc::SIGTERM)
}

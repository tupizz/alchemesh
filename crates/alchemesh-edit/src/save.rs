//! Puts a file in place only when it is complete, and never over another one.
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Part of a name that no other run and no other call of this one uses.
pub(crate) fn unique() -> String {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format!(
        "{}-{}-{}",
        std::process::id(),
        now.as_nanos(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

/// Writes a file that must not exist yet and waits until the disk has it.
pub(crate) fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes).and_then(|()| file.sync_all())
}

/// A complete file next to its destination, under a temporary name. Removed when dropped.
pub(crate) struct Pending(PathBuf);

impl Pending {
    pub fn write(bytes: &[u8], output: &Path) -> Result<Self, String> {
        let folder = match output.parent() {
            Some(folder) if folder != Path::new("") => folder,
            _ => Path::new("."),
        };
        let pending = Self(folder.join(format!(".alchemesh-edit-{}.tmp", unique())));
        write_new(&pending.0, bytes)
            .map_err(|e| format!("cannot write in '{}': {e}", folder.display()))?;
        Ok(pending)
    }

    /// The bytes as they came back from the disk.
    pub fn read(&self) -> Result<Vec<u8>, String> {
        fs::read(&self.0).map_err(|e| format!("cannot read back '{}': {e}", self.0.display()))
    }

    /// Gives the file its final name in one step. A hard link fails when the name is taken,
    /// links included, while a rename would replace what is there.
    pub fn publish(self, output: &Path) -> Result<(), String> {
        fs::hard_link(&self.0, output).map_err(|e| match e.kind() {
            ErrorKind::AlreadyExists => taken(output),
            _ => format!(
                "cannot create '{}': {e} (the folder has to be on a file system with hard links)",
                output.display()
            ),
        })
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        // Nothing useful can be done about a leftover with a temporary name.
        let _ = fs::remove_file(&self.0);
    }
}

pub(crate) fn taken(output: &Path) -> String {
    format!("'{}' already exists, choose a new name", output.display())
}

//! Puts a file in place only when it is complete, and never over another one.
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// A complete file next to its destination, under a temporary name. Removed when dropped.
pub(crate) struct Pending(PathBuf);

impl Pending {
    pub fn write(bytes: &[u8], output: &Path) -> Result<Self, String> {
        let folder = match output.parent() {
            Some(folder) if folder != Path::new("") => folder,
            _ => Path::new("."),
        };
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let name = format!(".sculta-edit-{}-{}.tmp", std::process::id(), now.as_nanos());
        let path = folder.join(name);
        let fail = |e: io::Error| format!("cannot write in '{}': {e}", folder.display());
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(fail)?;
        let pending = Self(path);
        file.write_all(bytes)
            .and_then(|()| file.sync_all())
            .map_err(fail)?;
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

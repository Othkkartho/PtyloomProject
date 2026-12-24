use aes::cipher::{block_padding::Pkcs7, BlockModeDecrypt, BlockModeEncrypt, KeyIvInit};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use pbkdf2::pbkdf2_hmac;
use ptyloom_protocol::{EncryptedSecretPayload, MasterKeyMode};
use rand::rngs::SysRng;
use rand::TryRng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256, Sha512};
use std::fs;
use std::path::Path;
use subtle::ConstantTimeEq;
use thiserror::Error;
use tracing::{info, warn};
use zeroize::{Zeroize, Zeroizing};

type Aes256CbcEnc = cbc::Encryptor<aes::Aes256>;
type Aes256CbcDec = cbc::Decryptor<aes::Aes256>;

const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 12;
const IV_LEN: usize = 16;
const SALT_LEN: usize = 16;

pub const VAULT_PBKDF2_ITERATIONS: u32 = 200_000;
const APP_INTERNAL_FIXED_SECRET: &[u8] = b"ptyloom::convenience-master-key::v1::static-pepper::9f84e1c2b7a0";
const VERIFIER_DOMAIN: &[u8] = b"ptyloom-vault-verifier-v1";

#[derive(Debug, Error)]
pub enum VaultError {
    #[error("Keyring error: {0}")]
    Keyring(String),
    #[error("Encryption error")]
    Encrypt,
    #[error("Decryption error")]
    Decrypt,
    #[error("Invalid key or ciphertext encoding")]
    Encoding,
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfigVaultSection {
    pub kdf: String,
    pub cipher: String,
    pub iterations: u32,
    pub salt_b64: String,
    pub iv_b64: String,
    pub ciphertext_b64: String,
    pub mac_b64: String,
    pub verifier_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultConfigFile {
    #[serde(default = "default_config_version")]
    pub version: u32,
    #[serde(default)]
    pub master_key_mode: MasterKeyMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vault: Option<ConfigVaultSection>,
}

fn default_config_version() -> u32 {
    1
}

impl Default for VaultConfigFile {
    fn default() -> Self {
        Self {
            version: 1,
            master_key_mode: MasterKeyMode::Default,
            vault: None,
        }
    }
}

pub fn load_vault_config(path: &Path) -> Result<VaultConfigFile, VaultError> {
    if !path.exists() {
        return Ok(VaultConfigFile::default());
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&raw)?)
}

pub fn save_vault_config(path: &Path, cfg: &VaultConfigFile) -> Result<(), VaultError> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let json = serde_json::to_string_pretty(cfg)?;
    fs::write(path, json.as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Derives `(enc_key, mac_key, verifier)` from a master password and salt via PBKDF2-HMAC-SHA512.
pub fn derive_vault_keys(
    password: &str,
    salt: &[u8],
    iterations: u32,
) -> (Zeroizing<[u8; 32]>, Zeroizing<[u8; 32]>, [u8; 32]) {
    let iters = iterations.max(10_000);
    let mut dk = Zeroizing::new([0u8; 64]);
    pbkdf2_hmac::<Sha512>(password.as_bytes(), salt, iters, &mut *dk);

    let mut enc_key = Zeroizing::new([0u8; 32]);
    enc_key.copy_from_slice(&dk[..32]);
    let mut mac_key = Zeroizing::new([0u8; 32]);
    mac_key.copy_from_slice(&dk[32..64]);

    let mut v_hasher = Sha512::new();
    v_hasher.update(&*mac_key);
    v_hasher.update(VERIFIER_DOMAIN);
    let v_digest = v_hasher.finalize();
    let mut verifier = [0u8; 32];
    verifier.copy_from_slice(&v_digest[..32]);

    (enc_key, mac_key, verifier)
}

fn compute_sha512_mac(mac_key: &[u8; 32], iv: &[u8], ciphertext: &[u8]) -> [u8; 32] {
    let mut hasher = Sha512::new();
    hasher.update(mac_key);
    hasher.update(iv);
    hasher.update(ciphertext);
    hasher.update(mac_key);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest[..32]);
    out
}

/// Generates a random salt for PBKDF2-HMAC-SHA512.
pub fn generate_salt() -> Result<[u8; SALT_LEN], VaultError> {
    let mut salt = [0u8; SALT_LEN];
    SysRng
        .try_fill_bytes(&mut salt)
        .map_err(|_| VaultError::Encrypt)?;
    Ok(salt)
}

/// Encrypts plaintext using AES-256-CBC (PKCS7 padding) + SHA-512 MAC (Encrypt-then-MAC).
pub fn encrypt_aes256_cbc_with_key(
    enc_key: &[u8; 32],
    mac_key: &[u8; 32],
    plaintext: &[u8],
) -> Result<EncryptedSecretPayload, VaultError> {
    let mut iv = [0u8; IV_LEN];
    SysRng
        .try_fill_bytes(&mut iv)
        .map_err(|_| VaultError::Encrypt)?;

    let ciphertext = Aes256CbcEnc::new(enc_key.into(), (&iv).into())
        .encrypt_padded_vec::<Pkcs7>(plaintext);
    let mac = compute_sha512_mac(mac_key, &iv, &ciphertext);

    Ok(EncryptedSecretPayload {
        iv_b64: B64.encode(iv),
        ciphertext_b64: B64.encode(ciphertext),
        mac_b64: B64.encode(mac),
    })
}

/// Verifies the SHA-512 MAC in constant time and decrypts AES-256-CBC (PKCS7) ciphertext.
pub fn decrypt_aes256_cbc_with_key(
    enc_key: &[u8; 32],
    mac_key: &[u8; 32],
    payload: &EncryptedSecretPayload,
) -> Result<Zeroizing<Vec<u8>>, VaultError> {
    let iv = B64.decode(&payload.iv_b64).map_err(|_| VaultError::Encoding)?;
    let ciphertext = B64
        .decode(&payload.ciphertext_b64)
        .map_err(|_| VaultError::Encoding)?;
    let mac = B64
        .decode(&payload.mac_b64)
        .map_err(|_| VaultError::Encoding)?;
    if iv.len() != IV_LEN || mac.len() != 32 {
        return Err(VaultError::Decrypt);
    }

    let expected_mac = compute_sha512_mac(mac_key, &iv, &ciphertext);
    if !bool::from(expected_mac.ct_eq(&mac)) {
        return Err(VaultError::Decrypt);
    }

    let iv_arr: [u8; IV_LEN] = iv.try_into().map_err(|_| VaultError::Decrypt)?;
    let plaintext = Aes256CbcDec::new(enc_key.into(), (&iv_arr).into())
        .decrypt_padded_vec::<Pkcs7>(&ciphertext)
        .map_err(|_| VaultError::Decrypt)?;
    Ok(Zeroizing::new(plaintext))
}

/// Wraps a 32-byte master key into a `ConfigVaultSection` using PBKDF2-SHA512 + AES-256-CBC.
pub fn create_config_vault_section(
    password: &str,
    master_key: &[u8; KEY_LEN],
    iterations: u32,
) -> Result<ConfigVaultSection, VaultError> {
    let salt = generate_salt()?;
    let (enc_key, mac_key, verifier) = derive_vault_keys(password, &salt, iterations);
    let payload = encrypt_aes256_cbc_with_key(&enc_key, &mac_key, master_key)?;
    Ok(ConfigVaultSection {
        kdf: "pbkdf2-sha512".into(),
        cipher: "aes-256-cbc".into(),
        iterations,
        salt_b64: B64.encode(salt),
        iv_b64: payload.iv_b64,
        ciphertext_b64: payload.ciphertext_b64,
        mac_b64: payload.mac_b64,
        verifier_b64: B64.encode(verifier),
    })
}

/// Verifies password against `ConfigVaultSection` and unwraps the 32-byte master key.
pub fn unwrap_config_vault_section(
    section: &ConfigVaultSection,
    password: &str,
) -> Result<Option<Zeroizing<[u8; KEY_LEN]>>, VaultError> {
    let salt = B64
        .decode(&section.salt_b64)
        .map_err(|_| VaultError::Encoding)?;
    let expected_verifier = B64
        .decode(&section.verifier_b64)
        .map_err(|_| VaultError::Encoding)?;
    if expected_verifier.len() != 32 {
        return Err(VaultError::Encoding);
    }

    let (enc_key, mac_key, verifier) = derive_vault_keys(password, &salt, section.iterations);
    if !bool::from(verifier.ct_eq(&expected_verifier)) {
        return Ok(None);
    }

    let payload = EncryptedSecretPayload {
        iv_b64: section.iv_b64.clone(),
        ciphertext_b64: section.ciphertext_b64.clone(),
        mac_b64: section.mac_b64.clone(),
    };
    let unwrapped = decrypt_aes256_cbc_with_key(&enc_key, &mac_key, &payload)?;
    if unwrapped.len() != KEY_LEN {
        return Err(VaultError::Decrypt);
    }
    let mut key = [0u8; KEY_LEN];
    key.copy_from_slice(&unwrapped);
    Ok(Some(Zeroizing::new(key)))
}

#[cfg(target_os = "windows")]
fn read_device_fingerprint() -> String {
    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(
            hkey: isize,
            lp_sub_key: *const u16,
            lp_value: *const u16,
            dw_flags: u32,
            pdw_type: *mut u32,
            pv_data: *mut u8,
            pcb_data: *mut u32,
        ) -> i32;
    }

    const HKEY_LOCAL_MACHINE: isize = 0x80000002u32 as i32 as isize;
    const RRF_RT_REG_SZ: u32 = 0x00000002;
    const RRF_SUBKEY_WOW6464KEY: u32 = 0x00010000;

    let subkey: Vec<u16> = "SOFTWARE\\Microsoft\\Cryptography\0".encode_utf16().collect();
    let value: Vec<u16> = "MachineGuid\0".encode_utf16().collect();
    let mut buf = vec![0u8; 256];
    let mut buf_len = buf.len() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY,
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            &mut buf_len,
        )
    };
    if status == 0 && buf_len >= 2 {
        let u16_slice =
            unsafe { std::slice::from_raw_parts(buf.as_ptr() as *const u16, (buf_len / 2) as usize) };
        let nul_pos = u16_slice.iter().position(|&c| c == 0).unwrap_or(u16_slice.len());
        let guid = String::from_utf16_lossy(&u16_slice[..nul_pos]).trim().to_string();
        if !guid.is_empty() {
            return format!("win-guid:{guid}");
        }
    }

    let comp = std::env::var("COMPUTERNAME").unwrap_or_default();
    let dom = std::env::var("USERDOMAIN").unwrap_or_default();
    let user = std::env::var("USERNAME").unwrap_or_default();
    format!("win-env:{comp}:{dom}:{user}")
}

#[cfg(target_os = "macos")]
fn read_device_fingerprint() -> String {
    if let Ok(output) = std::process::Command::new("ioreg")
        .args(["-rd1", "-c", "IOPlatformExpertDevice"])
        .output()
    {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines() {
                if line.contains("IOPlatformUUID") {
                    if let Some(val) = line.split('"').nth(3) {
                        let trimmed = val.trim();
                        if !trimmed.is_empty() {
                            return format!("mac-uuid:{trimmed}");
                        }
                    }
                }
            }
        }
    }
    let host = std::env::var("HOSTNAME").unwrap_or_default();
    let user = std::env::var("USER").unwrap_or_default();
    format!("mac-env:{host}:{user}")
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn read_device_fingerprint() -> String {
    for path in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(content) = fs::read_to_string(path) {
            let trimmed = content.trim();
            if !trimmed.is_empty() {
                return format!("linux-mid:{trimmed}");
            }
        }
    }
    let host = std::env::var("HOSTNAME").unwrap_or_default();
    let user = std::env::var("USER").unwrap_or_default();
    format!("linux-env:{host}:{user}")
}

/// Derives a deterministic 32-byte master key for Convenience Mode by hashing
/// the device-unique fingerprint together with the application's fixed secret.
pub fn derive_convenience_key() -> Zeroizing<[u8; KEY_LEN]> {
    let fingerprint = read_device_fingerprint();
    let mut hasher = Sha256::new();
    hasher.update(APP_INTERNAL_FIXED_SECRET);
    hasher.update(b"\0");
    hasher.update(fingerprint.as_bytes());
    hasher.update(b"\0");
    hasher.update(b"ptyloom-convenience-v1");
    let digest = hasher.finalize();
    let mut key = [0u8; KEY_LEN];
    key.copy_from_slice(&digest);
    Zeroizing::new(key)
}

/// Envelope Encryption Vault:
/// Encrypts individual secrets using AES-256-GCM with per-secret random nonces
/// using a 256-bit Master Key supplied by the active MasterKeyMode.
pub struct SecretVault {
    master_key: Zeroizing<[u8; KEY_LEN]>,
}

impl SecretVault {
    /// Creates an in-memory vault from a caller-provided 256-bit key.
    pub fn from_raw_key(key: [u8; KEY_LEN]) -> Self {
        Self {
            master_key: Zeroizing::new(key),
        }
    }

    /// Creates an in-memory ephemeral vault (ideal for unit tests).
    pub fn ephemeral() -> Self {
        let mut key = [0u8; KEY_LEN];
        SysRng
            .try_fill_bytes(&mut key)
            .expect("OS cryptographic RNG unavailable");
        Self {
            master_key: Zeroizing::new(key),
        }
    }

    /// Loads or initializes the 256-bit master key from the OS keyring,
    /// falling back to `fallback_key_path` if no OS keyring daemon is available.
    pub fn open(service: &str, account: &str, fallback_key_path: &Path) -> Result<Self, VaultError> {
        match Self::load_or_create_keyring(service, account) {
            Ok(key) => {
                info!("Initialized SecretVault using OS Keyring");
                Ok(Self { master_key: key })
            }
            Err(err) => {
                warn!("OS Keyring unavailable ({err}); using fallback master key file");
                let key = Self::load_or_create_file(fallback_key_path)?;
                Ok(Self { master_key: key })
            }
        }
    }

    /// Best-effort deletion of the OS keyring entry and fallback file (used when moving into Vault mode).
    pub fn delete_keyring_entry(service: &str, account: &str, fallback_key_path: Option<&Path>) {
        if let Ok(entry) = keyring::Entry::new(service, account) {
            let _ = entry.delete_credential();
        }
        if let Some(p) = fallback_key_path {
            let _ = fs::remove_file(p);
        }
    }

    fn load_or_create_keyring(
        service: &str,
        account: &str,
    ) -> Result<Zeroizing<[u8; KEY_LEN]>, VaultError> {
        let entry = keyring::Entry::new(service, account)
            .map_err(|e| VaultError::Keyring(e.to_string()))?;

        match entry.get_password() {
            Ok(encoded) => Self::decode_key(&encoded),
            Err(keyring::Error::NoEntry) => {
                let mut raw = [0u8; KEY_LEN];
                SysRng
                    .try_fill_bytes(&mut raw)
                    .map_err(|e| VaultError::Keyring(format!("OS RNG failed: {e}")))?;
                let mut encoded = B64.encode(raw);
                let res = entry.set_password(&encoded);
                encoded.zeroize();
                res.map_err(|e| VaultError::Keyring(e.to_string()))?;
                Ok(Zeroizing::new(raw))
            }
            Err(e) => Err(VaultError::Keyring(e.to_string())),
        }
    }

    fn load_or_create_file(path: &Path) -> Result<Zeroizing<[u8; KEY_LEN]>, VaultError> {
        if path.exists() {
            let content = Zeroizing::new(fs::read_to_string(path)?);
            return Self::decode_key(content.trim());
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut raw = [0u8; KEY_LEN];
        SysRng
            .try_fill_bytes(&mut raw)
            .map_err(|_| VaultError::Encrypt)?;
        let mut encoded = B64.encode(raw);
        fs::write(path, encoded.as_bytes())?;
        encoded.zeroize();

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
        }

        Ok(Zeroizing::new(raw))
    }

    fn decode_key(encoded: &str) -> Result<Zeroizing<[u8; KEY_LEN]>, VaultError> {
        let bytes = Zeroizing::new(B64.decode(encoded).map_err(|_| VaultError::Encoding)?);
        if bytes.len() != KEY_LEN {
            return Err(VaultError::Encoding);
        }
        let mut arr = [0u8; KEY_LEN];
        arr.copy_from_slice(&bytes);
        Ok(Zeroizing::new(arr))
    }

    pub fn encrypt(&self, plaintext: &str) -> Result<String, VaultError> {
        let cipher = Aes256Gcm::new_from_slice(&*self.master_key).map_err(|_| VaultError::Encrypt)?;
        let mut nonce_bytes = [0u8; NONCE_LEN];
        SysRng
            .try_fill_bytes(&mut nonce_bytes)
            .map_err(|_| VaultError::Encrypt)?;
        let nonce = Nonce::from(nonce_bytes);

        let ciphertext = cipher
            .encrypt(&nonce, plaintext.as_bytes())
            .map_err(|_| VaultError::Encrypt)?;

        let mut combined = Vec::with_capacity(NONCE_LEN + ciphertext.len());
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);
        Ok(B64.encode(combined))
    }

    pub fn decrypt(&self, encoded: &str) -> Result<String, VaultError> {
        let raw = B64.decode(encoded).map_err(|_| VaultError::Encoding)?;
        if raw.len() <= NONCE_LEN {
            return Err(VaultError::Decrypt);
        }
        let (nonce_bytes, ciphertext) = raw.split_at(NONCE_LEN);
        let cipher = Aes256Gcm::new_from_slice(&*self.master_key).map_err(|_| VaultError::Decrypt)?;
        let nonce_arr: [u8; NONCE_LEN] = nonce_bytes.try_into().map_err(|_| VaultError::Decrypt)?;
        let nonce = Nonce::from(nonce_arr);

        let plaintext_bytes = Zeroizing::new(
            cipher
                .decrypt(&nonce, ciphertext)
                .map_err(|_| VaultError::Decrypt)?,
        );
        String::from_utf8(plaintext_bytes.to_vec()).map_err(|_| VaultError::Encoding)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_unique_nonces() {
        let vault = SecretVault::ephemeral();
        let c1 = vault.encrypt("super-secret-password").unwrap();
        let c2 = vault.encrypt("super-secret-password").unwrap();
        assert_ne!(c1, c2);
        assert_eq!(vault.decrypt(&c1).unwrap(), "super-secret-password");
        assert_eq!(vault.decrypt(&c2).unwrap(), "super-secret-password");
    }

    #[test]
    fn tampered_ciphertext_fails() {
        let vault = SecretVault::ephemeral();
        let mut raw = B64.decode(vault.encrypt("hello").unwrap()).unwrap();
        let last = raw.len() - 1;
        raw[last] ^= 0xff;
        let tampered = B64.encode(raw);
        assert!(vault.decrypt(&tampered).is_err());
    }

    #[test]
    fn pbkdf2_sha512_aes256_cbc_roundtrip_wrong_pw_and_tamper() {
        let master_key = [0x42u8; KEY_LEN];
        let section = create_config_vault_section("my-vault-pw!", &master_key, 10_000).unwrap();
        assert_eq!(section.kdf, "pbkdf2-sha512");
        assert_eq!(section.cipher, "aes-256-cbc");

        // Correct password unwraps exact master key
        let unwrapped = unwrap_config_vault_section(&section, "my-vault-pw!").unwrap();
        assert_eq!(unwrapped.as_deref(), Some(&master_key));

        // Wrong password returns None
        assert!(unwrap_config_vault_section(&section, "wrong-pw").unwrap().is_none());

        // Tampered ciphertext fails MAC verification
        let mut raw = B64.decode(&section.ciphertext_b64).unwrap();
        raw[0] ^= 0xAA;
        let mut tampered = section.clone();
        tampered.ciphertext_b64 = B64.encode(raw);
        assert!(unwrap_config_vault_section(&tampered, "my-vault-pw!").is_err());
    }

    #[test]
    fn convenience_key_is_deterministic() {
        let k1 = derive_convenience_key();
        let k2 = derive_convenience_key();
        assert_eq!(*k1, *k2);
        assert_ne!(*k1, [0u8; KEY_LEN]);
    }
}

use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-env-changed=FALQON_DEPLOYMENT_DOMAIN");
    println!("cargo:rerun-if-changed=deployments/mainnet.hex");
    // The deployment domain is public (it is stored in every vault and shipped to the browser).
    // Without an override, builds use the committed mainnet domain so anyone can reproduce the
    // deployed mainnet binary with `solana-verify build`.
    let value = env::var("FALQON_DEPLOYMENT_DOMAIN").unwrap_or_else(|_| {
        fs::read_to_string("deployments/mainnet.hex")
            .map(|text| text.trim().to_string())
            .unwrap_or_else(|_| "00".repeat(32))
    });
    assert!(
        value.len() == 64 && value.is_ascii(),
        "expected 32 bytes of hex"
    );
    let mut domain = [0u8; 32];
    for (index, byte) in domain.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[index * 2..index * 2 + 2], 16)
            .expect("invalid deployment domain");
    }
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("solana") {
        assert!(
            domain != [0; 32],
            "FALQON_DEPLOYMENT_DOMAIN is required for SBF builds"
        );
    }
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("deployment.bin"),
        domain,
    )
    .expect("write deployment domain");
}

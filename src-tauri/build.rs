fn main() {
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/icon.png");
    println!("cargo:rerun-if-changed=icons/32x32.png");
    println!("cargo:rerun-if-changed=icons/128x128.png");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=../web");
    println!("cargo:rerun-if-changed=../web/index.html");
    println!("cargo:rerun-if-changed=../web/styles.css");
    println!("cargo:rerun-if-changed=../web/app.js");
    println!("cargo:rerun-if-changed=../web/bridge.js");
    println!("cargo:rerun-if-changed=../web/guide-svgs.js");

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env != "msvc" {
        println!("cargo:rerun-if-changed=c_shims/msvc_compat.c");
        cc::Build::new()
            .file("c_shims/msvc_compat.c")
            .compile("msvc_compat");
        println!("cargo:rustc-link-lib=ole32");
        println!("cargo:rustc-link-lib=advapi32");
        println!("cargo:rustc-link-lib=kernel32");
    }
    tauri_build::build()
}

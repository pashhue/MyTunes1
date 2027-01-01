fn main() {
    // Тестовая сборка MinGW: грузим программу по постоянному адресу, как в эмуляторе, где она работает.
    let var = |k: &str| std::env::var(k).unwrap_or_default();
    if var("CARGO_CFG_TARGET_OS") == "windows" && var("CARGO_CFG_TARGET_ENV") == "gnu" {
        println!("cargo:rustc-link-arg-bins=-Wl,--disable-dynamicbase,--disable-high-entropy-va");
    }
    tauri_build::build()
}

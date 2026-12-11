fn main() {
    for name in ["LUMINA_UPDATE_URL", "LUMINA_UPDATE_PUBLIC_KEY"] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    println!(
        "cargo:rustc-env=LUMINA_TARGET={}",
        std::env::var("TARGET").unwrap()
    );
    tauri_build::build()
}

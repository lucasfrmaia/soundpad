#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = vortex_soundpad_lib::audio::apo_installer::maybe_handle_cli_admin_command() {
        std::process::exit(code);
    }
    vortex_soundpad_lib::run()
}

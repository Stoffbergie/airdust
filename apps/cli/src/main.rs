use std::env;

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn format_banner() -> String {
    format!("airdust {VERSION} (scaffold)")
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--version" || arg == "-V") {
        println!("{VERSION}");
        return;
    }
    println!("{}", format_banner());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn banner_includes_package_version() {
        assert!(format_banner().contains(VERSION));
    }
}

{
  description = "Alchemesh — pure-Rust headless 3D polyhedral modeling engine, CLI, MCP server, and CAD tools";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f:
        nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      cargoToml = builtins.fromTOML (builtins.readFile ./Cargo.toml);
      version = cargoToml.workspace.package.version;
    in
    {
      packages = forAllSystems (pkgs:
        let
          common = {
            inherit version;
            src = self;
            cargoLock.lockFile = ./Cargo.lock;
            doCheck = false;
            meta = with pkgs.lib; {
              description = "Headless pure-Rust 3D polyhedral modeling engine for AI agents";
              homepage = "https://github.com/tupizz/alchemesh";
              license = licenses.gpl3Plus;
              mainProgram = "alchemesh";
            };
          };
          alchemesh = pkgs.rustPlatform.buildRustPackage (common // {
            pname = "alchemesh";
            cargoBuildFlags = [ "-p" "alchemesh-cli" "-p" "alchemesh-mcp" ];
          });
          alchemesh-cad = pkgs.rustPlatform.buildRustPackage (common // {
            pname = "alchemesh-cad";
            cargoBuildFlags = [ "-p" "alchemesh-cad" ];
            meta = common.meta // { mainProgram = "alchemesh-cad"; };
          });
          alchemesh-server = pkgs.rustPlatform.buildRustPackage (common // {
            pname = "alchemesh-server";
            cargoBuildFlags = [ "-p" "alchemesh-server" ];
            meta = common.meta // { mainProgram = "alchemesh-server"; };
          });
        in
        {
          default = alchemesh;
          inherit alchemesh alchemesh-cad alchemesh-server;
        });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = with pkgs; [
            cargo
            rustc
            clippy
            rustfmt
            nodejs_22
            binaryen
            python3
          ];
        };
      });
    };
}

//! `src/tools.json` and `src/prompts.json` are written by hand, and the MCP servers read them when they run.
//! A mistake in one of them has to stop here and not in a server.

use alchemesh_core::Format;
use serde_json::Value;

fn read(text: &str) -> Vec<Value> {
    serde_json::from_str(text).expect("the file is JSON with a list")
}

#[test]
fn every_tool_says_what_it_does_and_what_it_takes() {
    let tools = read(include_str!("../src/tools.json"));
    let names: Vec<_> = tools.iter().map(|tool| tool["name"].as_str().expect("a name")).collect();
    assert_eq!(names, ["eval", "inspect", "tx", "export"]);
    for tool in &tools {
        let name = &tool["name"];
        assert!(tool["description"].as_str().is_some_and(|text| !text.is_empty()), "{name}");
        assert_eq!(tool["inputSchema"]["type"], "object", "{name}");
        let arguments = tool["inputSchema"]["properties"].as_object().expect("arguments");
        for (argument, says) in arguments {
            let kind = says["type"].as_str().unwrap_or_default();
            assert!(["string", "boolean", "integer", "array"].contains(&kind), "{name}: {argument} is of type '{kind}'");
            assert_eq!(kind == "array", says["items"]["type"] == "string", "{name}: {argument}");
        }
        for needed in tool["inputSchema"]["required"].as_array().into_iter().flatten() {
            assert!(arguments.contains_key(needed.as_str().expect("a name")), "{name}: {needed} is needed and unknown");
        }
    }
}

#[test]
fn the_program_puts_the_language_and_the_formats_in_the_list() {
    let tools = alchemesh_app::tools::schema();
    let text = |tool: usize| tools[tool]["description"].as_str().expect("a description").to_string();
    assert!(text(0).starts_with("Run Alchemesh-Pipe (") && text(0).contains(").\n") && text(0).contains("cyl("), "{}", text(0));
    let export = text(3);
    let listed: Vec<_> = export.split(|c: char| !c.is_ascii_alphanumeric() && c != '.').flat_map(|word| word.strip_prefix('.')).map(|word| word.trim_end_matches('.')).collect();
    let written: Vec<_> = Format::ALL.iter().filter(|format| format.can_export()).flat_map(|format| format.extensions()).copied().collect();
    assert!(!written.is_empty());
    for extension in written {
        assert!(listed.contains(&extension), "export does not say .{extension}: {export}");
    }
    for tool in 0..4 {
        assert!(!text(tool).contains("{language}") && !text(tool).contains("{formats}"), "{}", text(tool));
    }
}

#[test]
fn every_prompt_says_what_it_does_and_what_it_takes() {
    for prompt in read(include_str!("../src/prompts.json")) {
        let name = prompt["name"].as_str().expect("a name").to_string();
        assert!(prompt["description"].as_str().is_some_and(|text| !text.is_empty()), "{name}");
        for argument in prompt["arguments"].as_array().expect("arguments") {
            assert!(argument["name"].is_string() && argument["description"].is_string() && argument["required"].is_boolean(), "{name}");
        }
    }
}

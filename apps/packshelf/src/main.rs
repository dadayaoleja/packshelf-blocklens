#![windows_subsystem = "windows"]

use std::borrow::Cow;
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoop},
    window::WindowBuilder,
};
use wry::{
    WebContext, WebViewBuilder,
    http::{Response, StatusCode, header},
};

macro_rules! asset {
    ($name:literal) => {
        include_bytes!(concat!("../web/", $name))
    };
}

fn migration_response(path: &str, directory: &std::path::Path) -> Option<Response<Cow<'static, [u8]>>> {
    let name = path.strip_prefix("/migration/")?;
    let kind = if name == "index.json" {
        "application/json"
    } else {
        let index = name.strip_suffix(".bin")?;
        if index.is_empty() || !index.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        "application/octet-stream"
    };
    let bytes = std::fs::read(directory.join(name)).ok()?;
    Response::builder()
        .header(header::CONTENT_TYPE,kind)
        .header(header::CACHE_CONTROL,"no-store")
        .body(Cow::Owned(bytes))
        .ok()
}

fn raw_pack(path: &str, directory: &std::path::Path) -> Option<Response<Cow<'static,[u8]>>> {
    let name = path.strip_prefix("/packs/")?;
    let id = name.strip_suffix(".zip")?;
    if id.len() != 20 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let bytes = std::fs::read(directory.join(name)).ok()?;
    Response::builder()
        .header(header::CONTENT_TYPE,"application/zip")
        .body(Cow::Owned(bytes))
        .ok()
}

fn asset_response(path: &str) -> Response<Cow<'static, [u8]>> {
    let (kind, bytes): (&str, &[u8]) = match path {
        "/" | "/PackShelf.html" => ("text/html; charset=utf-8", asset!("PackShelf.html")),
        "/three.js" => ("text/javascript", include_bytes!("../../../vendor/three.js")),
        "/zip.js" => ("text/javascript", include_bytes!("../../../vendor/zip.js")),
        "/texture-edits.js" => ("text/javascript", asset!("texture-edits.js")),
        "/app.js" => ("text/javascript", asset!("app.js")),
        "/catalog.js" => ("text/javascript", asset!("catalog.js")),
        "/model-viewer.js" => ("text/javascript", asset!("model-viewer.js")),
        "/style.css" => ("text/css; charset=utf-8", asset!("style.css")),
        _ => return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Cow::Borrowed(&[][..]))
            .unwrap(),
    };
    Response::builder()
        .header(header::CONTENT_TYPE,kind)
        .header("X-Content-Type-Options","nosniff")
        .body(Cow::Borrowed(bytes))
        .unwrap()
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or("LOCALAPPDATA is missing")?;
    let app_dir = std::path::PathBuf::from(app_data).join("PackShelf");
    let profile = app_dir.join("WebView2");
    let migration = app_dir.join("Migration");
    let packs = std::env::current_exe()?.with_file_name("packs");
    std::fs::create_dir_all(&profile)?;
    let mut context = WebContext::new(Some(profile));
    let event_loop = EventLoop::new();
    let window = WindowBuilder::new()
        .with_title("PackShelf")
        .with_inner_size(LogicalSize::new(1440,940))
        .with_min_inner_size(LogicalSize::new(640,520))
        .build(&event_loop)?;

    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((13,14,15,255))
        .with_asynchronous_custom_protocol("packshelf".into(), move |_id, request, responder| {
            let resource = request.uri().path().to_owned();
            if resource.starts_with("/packs/") || resource.starts_with("/migration/") {
                let (packs,migration) = (packs.clone(),migration.clone());
                std::thread::spawn(move || {
                    responder.respond(raw_pack(&resource,&packs)
                        .or_else(|| migration_response(&resource,&migration))
                        .unwrap_or_else(|| asset_response(&resource)));
                });
            } else {
                responder.respond(asset_response(&resource));
            }
        })
        .with_navigation_handler(|url| url == "http://packshelf.localhost/" || url == "http://packshelf.localhost/PackShelf.html")
        .with_url("packshelf://localhost/PackShelf.html");

    let webview = builder.build(&window)?;

    event_loop.run(move |event,_,flow| {
        let _keep_alive = (&webview,&window,&context);
        *flow = ControlFlow::Wait;
        if matches!(event,Event::WindowEvent {event:WindowEvent::CloseRequested,..}) {
            *flow = ControlFlow::Exit;
        }
    })
}

fn main() {
    if let Err(error) = run() {
        let _ = std::fs::write(std::env::temp_dir().join("packshelf-startup.txt"), error.to_string());
    }
}

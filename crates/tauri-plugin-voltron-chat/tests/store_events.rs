use tauri_plugin_voltron_chat::events::ChatEvent;
use tauri_plugin_voltron_chat::store::ChatStore;

fn chat_store() -> (tempfile::TempDir, ChatStore, String) {
    let dir = tempfile::tempdir().unwrap();
    let store = ChatStore::open(&dir.path().join("chat.db")).unwrap();
    let chat = store.create_chat("s", "claude-code", None, &[]).unwrap();
    (dir, store, chat.id)
}

fn text(t: &str) -> ChatEvent {
    ChatEvent::TextDone { text: t.into() }
}

#[test]
fn append_events_skips_deltas() {
    let (_d, store, chat) = chat_store();
    store
        .append_events(
            &chat,
            &[ChatEvent::TextDelta { text: "par".into() }, text("full")],
        )
        .unwrap();
    let events = store.events_after(&chat, 0).unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].event, text("full"));
}

#[test]
fn seq_is_monotonic_per_chat() {
    let (_d, store, chat) = chat_store();
    assert_eq!(
        store.append_events(&chat, &[text("a"), text("b")]).unwrap(),
        2
    );
    assert_eq!(store.append_event(&chat, &text("c")).unwrap(), 3);
    let seqs: Vec<u64> = store
        .events_after(&chat, 0)
        .unwrap()
        .iter()
        .map(|e| e.seq)
        .collect();
    assert_eq!(seqs, vec![1, 2, 3]);
}

#[test]
fn events_after_seq() {
    let (_d, store, chat) = chat_store();
    store
        .append_events(&chat, &[text("a"), text("b"), text("c")])
        .unwrap();
    let later = store.events_after(&chat, 2).unwrap();
    assert_eq!(later.len(), 1);
    assert_eq!(later[0].event, text("c"));
}

#[test]
fn stored_event_serializes_camel_case() {
    let (_d, store, chat) = chat_store();
    store.append_event(&chat, &text("a")).unwrap();
    let v = serde_json::to_value(&store.events_after(&chat, 0).unwrap()[0]).unwrap();
    assert_eq!(v["seq"], 1);
    assert!(v.get("at").is_some());
    assert!(v.get("event").is_some());
}

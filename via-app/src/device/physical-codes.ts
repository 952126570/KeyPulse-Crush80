export const codes = [
  'Escape',
  ...Array.from({length: 12}, (_, i) => 'F' + (i + 1)),
  ...`AudioVolumeMute PrintScreen ScrollLock Pause Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Insert Home PageUp Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash Delete End PageDown CapsLock KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Enter ShiftLeft KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight ArrowUp ControlLeft MetaLeft AltLeft Space AltRight Fn ContextMenu ControlRight ArrowLeft ArrowDown ArrowRight`.split(
    ' ',
  ),
];

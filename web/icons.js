// Simple stroke icons (original drawings). Static, trusted strings only.
window.Icons = (function () {
  var w = function (b, extra) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (extra || "") + ">" + b + "</svg>";
  };
  var slash = '<path d="M3 3l18 18"/>';
  var mic = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>';
  var phones = '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/>';
  var cloud = '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.2 9.2 4.5 4.5 0 0 0 7 18z"/>';
  var loop = '<path d="M17 2l3 3-3 3M20 5H8a5 5 0 0 0-5 5v2M7 22l-3-3 3-3M4 19h12a5 5 0 0 0 5-5v-2"/>';
  return {
    shuffle: w('<path d="M3 6h2c5 0 9 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3.5-1.6 5-3.5M14 9.5C15.5 7.6 17 6 19 6h2m-3-3 3 3-3 3"/>'),
    repeat: w(loop),
    repeatOne: w(loop + '<path d="M10.5 10 12.5 9v6"/>'),
    mic: w(mic), micOff: w(mic + slash), headphones: w(phones), headphonesOff: w(phones + slash),
    speaker: w('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
    speakerOff: w('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9l5 6M21 9l-5 6"/>'),
    list: w('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"/>'),
    leave: w('<path d="M3.5 14.5c4.6-4.4 12.4-4.4 17 0l-2.2 2.4-3.3-1.6v-2.6a12 12 0 0 0-6 0v2.6l-3.3 1.6z"/>'),
    discord: w('<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 5Q7 4 9 3.8L10 5Q12 4.7 14 5L15 3.8Q17 4 19 5Q22 10 22 17Q20 19 16.5 20L15.3 18L17.6 16.7Q12 19 6.4 16.7L8.7 18L7.5 20Q4 19 2 17Q2 10 5 5ZM10 12.5a1.8 2.1 0 1 1-3.6 0 1.8 2.1 0 1 1 3.6 0ZM17.6 12.5a1.8 2.1 0 1 1-3.6 0 1.8 2.1 0 1 1 3.6 0Z"/>'),
    voice: w('<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>'),
    code: w('<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>'),
    checks: w('<path d="M2 12.5l4 4L14 8"/><path d="M10 15.5l1 1L19 8"/>'),
    chat: w('<path d="M4 5h16v11H9l-5 4z"/>'),
    phone: w('<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>'),
    restart: w('<path d="M20 12a8 8 0 1 1-2.35-5.65"/><path d="M20 4v5h-5"/>'),
    timer: w('<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 3h5M12 3v3"/>'),
    check: w('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    pencil: w('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
    close: w('<path d="M6 6l12 12M18 6L6 18"/>'),
    minus: w('<path d="M5 12h14"/>'),
    chevLeft: w('<path d="M15 5l-7 7 7 7"/>'),
    chevRight: w('<path d="M9 5l7 7-7 7"/>'),
    trash: w('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    grip: w('<circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/>'),
    home: w('<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-6h4v6"/>'),
    star: w('<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>'),
    grid: w('<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>'),
    game: w('<path d="M7 8h10a4 4 0 0 1 3.9 4.9l-.9 3.8a2.3 2.3 0 0 1-4 .9L14.5 16h-5L8 17.6a2.3 2.3 0 0 1-4-.9l-.9-3.8A4 4 0 0 1 7 8z"/><path d="M8 11v3M6.5 12.5h3M15.5 12h.01M17.5 13.5h.01"/>'),
    power: w('<path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>'),
    bell: w('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>'),
    chip: w('<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="0.5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'),
    plus: w('<path d="M12 5v14M5 12h14"/>'),
    clock: w('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    weather: w('<circle cx="8" cy="8" r="3"/><path d="M8 2v1.5M2 8h1.5M3.8 3.8l1 1M12.2 3.8l-1 1"/><path d="M9 19h9a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6 1.2A3 3 0 0 0 9 19z"/>'),
    music: w('<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'),
    play: w('<path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/>'),
    pause: w('<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor"/>'),
    next: w('<path d="M5 5v14l10-7z" fill="currentColor"/><path d="M19 5v14"/>'),
    prev: w('<path d="M19 5v14L9 12z" fill="currentColor"/><path d="M5 5v14"/>'),
    download: w('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
    spark: w('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>'),
    clear: w('<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    moon: w('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
    partly: w('<circle cx="8" cy="8" r="3"/><path d="M8 2v1.5M2 8h1.5M3.8 3.8l1 1M12.2 3.8l-1 1"/><path d="M9 19h9a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6 1.2A3 3 0 0 0 9 19z"/>'),
    cloudy: w(cloud),
    fog: w('<path d="M7 13h10a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6 1.2A3 3 0 0 0 7 13z"/><path d="M4 17h16M7 21h10"/>'),
    rain: w(cloud + '<path d="M9 21l1-2M13 21l1-2"/>'),
    snow: w(cloud + '<path d="M9 21h.01M12 21h.01M15 21h.01" stroke-width="3"/>'),
    storm: w(cloud + '<path d="M12 14l-2 4h3l-2 4"/>'),
    sunrise: w('<path d="M12 3v6M9 6l3-3 3 3M4 18h16M7 14a5 5 0 0 1 10 0"/>'),
    sunset: w('<path d="M12 9V3M9 6l3 3 3-3M4 18h16M7 14a5 5 0 0 1 10 0"/>')
  };
})();

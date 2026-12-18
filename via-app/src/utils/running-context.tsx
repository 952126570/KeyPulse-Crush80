export const isStudio = !!window.pulseHid || location.protocol === 'crush80:';
export const isElectron = isStudio || /Electron/.test(navigator.userAgent);

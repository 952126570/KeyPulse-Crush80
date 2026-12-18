import React from 'react';
export function KeyWarnings({items}: {items: string[]}) {
  if (!items.length) return null;
  return (
    <div role="alert" className="keyWarnings">
      {items.map((text) => (
        <div key={text}>{text}</div>
      ))}
    </div>
  );
}

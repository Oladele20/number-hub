'use client';
import { useState } from 'react';

export default function PasswordField() {
  const [show, setShow] = useState(false);
  return (
    <label className="field">
      Password
      <span className="row" style={{ gap: '0.5rem' }}>
        <input
          className="input"
          name="password"
          type={show ? 'text' : 'password'}
          placeholder="At least 8 characters"
          minLength={8}
          required
        />
        <button type="button" className="btn-sm" onClick={() => setShow(!show)}>
          {show ? 'Hide' : 'Show'}
        </button>
      </span>
    </label>
  );
}

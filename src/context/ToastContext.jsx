import React, { createContext, useState, useContext, useCallback, useMemo, useRef, useEffect } from 'react';

export const ToastContext = createContext();

export const useToast = () => useContext(ToastContext);

export const ToastProvider = ({ children }) => {
  const [toast, setToast] = useState(null);

  // ⚠️ HAMKOR AUDITI 2026-08-15 — `showToast` HAR RENDERDA yangi funksiya edi.
  // U ilova bo'ylab `useEffect`/`useCallback` bog'liqliklarida turadi, demak
  // HAR toast ko'rsatilganda o'sha effektlar qaytadan ishga tushardi:
  //  · PartnerPage — statistika qayta yuklanardi (xato yo'lida to'xtovsiz
  //    halqa: xato → toast → qayta yuklash → yana xato…);
  //  · ObjectionContext — Firestore `onSnapshot` obunasi uzilib, qayta
  //    ulanardi (har safar qo'shimcha o'qish).
  // `useCallback` + `useMemo` bu zanjirni uzadi: funksiya doimiy bo'ladi va
  // faqat `toast` qiymati o'zgargandagina yangi kontekst qiymati beriladi.
  const timerRef = useRef(null);

  const dismissToast = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message, type = 'success', options = {}) => {
    const duration = options?.duration
      ?? (options?.actionLabel ? 6000 : type === 'error' ? 4500 : 2800);
    setToast({
      message,
      type,
      id: Date.now(),
      actionLabel: options?.actionLabel || null,
      onAction: typeof options?.onAction === 'function' ? options.onAction : null,
    });
    // Eski taymerni bekor qilamiz: ketma-ket ikki toast bo'lsa, birinchisining
    // taymeri ikkinchisini muddatidan oldin o'chirib yuborardi.
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setToast(null);
    }, duration);
  }, []);

  // Komponent yo'q qilinganda osilgan taymer state yangilashiga urinmasin.
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const value = useMemo(() => ({ toast, showToast, dismissToast }), [toast, showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
    </ToastContext.Provider>
  );
};

/* Copyright (c) 2026 OpenClaw Foundation · MIT (LICENSES/OpenClaw-MIT.txt)
 * e31bbf0 · chat-camera-capture.tsx and chat-attachment-picker-policy.ts.
 */
import { Camera, Image, X } from 'lucide-react';
import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import './chat-camera-capture.css';

type Stage = 'closed' | 'requesting' | 'live' | 'capturing' | 'review' | 'error';
type Capture = { stream?: MediaStream; releaseTrack?: () => void; photo?: File; photoUrl?: string };
export type ChatCameraHandle = { show(): boolean };

// The Dash runs at the top level. The browser's OS picker owns these two native paths.
export function usesNativeAttachmentCapture() {
  const ua = navigator.userAgent;
  return /Android/u.test(ua) && !/; wv\)/u.test(ua) &&
    (/Chrome\/[\d.]+(?: Mobile)? Safari\/[\d.]+(?: EdgA\/[\d.]+)?$/u.test(ua) || /Gecko\/[\d.]+ Firefox\/[\d.]+$/u.test(ua));
}

export function usesNativeAttachmentSourceMenu() {
  const { platform, maxTouchPoints, userAgent } = navigator;
  const ios = /iPad|iPhone|iPod/u.test(userAgent) || platform === 'MacIntel' && maxTouchPoints > 1;
  return ios && /AppleWebKit\//u.test(userAgent) && /Version\/[\d.]+(?: Mobile\/\S+)? Safari\/[\d.]+$/u.test(userAgent);
}

function releaseStream(capture: Capture) {
  capture.releaseTrack?.();
  capture.releaseTrack = undefined;
  capture.stream?.getTracks().forEach(track => track.stop());
  capture.stream = undefined;
}

function releaseCapture(capture: Capture | undefined) {
  if (!capture) return;
  releaseStream(capture);
  if (capture.photoUrl) URL.revokeObjectURL(capture.photoUrl);
}

function failureMessage(error: unknown) {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'El navegador no concedió acceso a la cámara.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'El navegador no encuentra la cámara seleccionada.';
  return 'El navegador no pudo iniciar la cámara.';
}

function nameCameraPhoto(blob: Blob) {
  const extension = blob.type === 'image/png' ? 'png' : 'jpg';
  return new File([blob], `camera-${Date.now()}.${extension}`, { type: blob.type });
}

export function ChatCameraCapture({ ref, onCapture, onUpload, onNativeCapture, onClose }: {
  ref: Ref<ChatCameraHandle>;
  onCapture: (file: File) => void;
  onUpload: () => void;
  onNativeCapture: () => void;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>('closed');
  const [view, setView] = useState<{ stream?: MediaStream; photoUrl?: string; error?: string; nativeFallback?: boolean }>({});
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const current = useRef<Capture | undefined>(undefined);
  const video = useRef<HTMLVideoElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  const retire = useCallback(() => {
    const capture = current.current;
    current.current = undefined;
    releaseCapture(capture);
  }, []);
  const close = useCallback(() => {
    retire();
    setView({});
    setStage('closed');
  }, [retire]);
  useLayoutEffect(() => {
    window.addEventListener('pagehide', close);
    return () => {
      window.removeEventListener('pagehide', close);
      retire();
    };
  }, [close, retire]);
  const mountPreview = useCallback((node: HTMLVideoElement | null) => {
    video.current = node;
    if (!node || !view.stream) return;
    node.srcObject = view.stream;
    return () => { node.srcObject = null; video.current = null; };
  }, [view.stream]);

  const fail = (capture: Capture, error: string, nativeFallback = false) => {
    if (current.current !== capture) return;
    releaseStream(capture);
    setView({ error, nativeFallback });
    setStage('error');
  };
  const start = async (selected: string) => {
    retire();
    const capture: Capture = {};
    current.current = capture;
    setDeviceId(selected);
    setView({});
    setStage('requesting');
    if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      fail(capture, 'La vista previa de la cámara no está disponible en este navegador.', true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: selected
        ? { deviceId: { exact: selected } } : { facingMode: { ideal: 'environment' } } });
      if (current.current !== capture) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      capture.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') {
        fail(capture, 'La cámara se ha detenido.');
        return;
      }
      const ended = () => fail(capture, 'La cámara se ha detenido.');
      track.addEventListener('ended', ended, { once: true });
      capture.releaseTrack = () => track.removeEventListener('ended', ended);
      setDeviceId(track.getSettings().deviceId ?? selected);
      setView({ stream });
      void navigator.mediaDevices.enumerateDevices().then(rows => {
        if (current.current === capture) setDevices(rows.filter(device => device.kind === 'videoinput'));
      }).catch(() => { /* enumeration does not block a usable preview */ });
    } catch (error) {
      fail(capture, failureMessage(error));
    }
  };
  useImperativeHandle(ref, () => ({ show() {
    if (current.current) return true;
    if (usesNativeAttachmentCapture()) return false;
    setDevices([]);
    void start('');
    return true;
  } }));

  const takePhoto = async () => {
    const capture = current.current;
    const preview = video.current;
    if (stage !== 'live' || !capture?.stream || !preview?.videoWidth || !preview.videoHeight) return;
    setStage('capturing');
    const canvas = document.createElement('canvas');
    try {
      canvas.width = preview.videoWidth;
      canvas.height = preview.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas no disponible');
      ctx.drawImage(preview, 0, 0);
      releaseStream(capture);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      if (current.current !== capture) return;
      if (!blob) throw new Error('La cámara no devolvió una imagen');
      capture.photo = nameCameraPhoto(blob);
      capture.photoUrl = URL.createObjectURL(blob);
      setView({ photoUrl: capture.photoUrl });
      setStage('review');
    } catch {
      fail(capture, 'No se pudo capturar la foto.');
    } finally {
      canvas.width = canvas.height = 0;
    }
  };
  const usePhoto = () => {
    const photo = current.current?.photo;
    if (stage !== 'review' || !photo) return;
    close();
    onCapture(photo);
  };
  const openPicker = (choose: () => void) => {
    if (!current.current) return;
    close();
    choose();
  };
  const reviewing = stage === 'review';
  const failed = stage === 'error';
  const waiting = stage === 'requesting' || stage === 'capturing';
  const primary = reviewing ? { label: 'Usar foto', choose: usePhoto } : view.nativeFallback
    ? { label: 'Abrir cámara del sistema', choose: () => openPicker(onNativeCapture) } : failed
      ? { label: 'Reintentar', choose: () => void start(deviceId) } : { label: 'Capturar', choose: () => void takePhoto() };
  return <Dialog open={stage !== 'closed'} onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="chat-camera" onOpenAutoFocus={event => {
      event.preventDefault();
      cancel.current?.focus();
    }} onCloseAutoFocus={event => {
      event.preventDefault();
      onClose();
    }}>
      <header>
        <div>
          <DialogTitle>Cámara</DialogTitle>
          <DialogDescription>{reviewing ? 'Revisa la foto antes de añadirla al borrador.' : 'Prepara el encuadre y captura una foto.'}</DialogDescription>
        </div>
        <Button variant="ghost" size="icon" type="button" aria-label="Cerrar cámara" onClick={close}><X size={16} aria-hidden="true" /></Button>
      </header>
      <div className="chat-camera__preview" aria-busy={waiting}>
        {reviewing ? <img src={view.photoUrl} alt="Foto capturada" /> :
          <video ref={mountPreview} autoPlay muted playsInline aria-label="Vista previa de la cámara" onLoadedData={event => {
            const node = event.currentTarget;
            if (stage === 'requesting' && current.current?.stream === node.srcObject && node.videoWidth > 0 && node.videoHeight > 0) setStage('live');
          }} onError={() => { if (current.current?.stream) fail(current.current, 'El navegador no pudo mostrar la cámara.'); }} />}
        {waiting && <div className="chat-camera__notice" role="status"><Camera aria-hidden="true" />
          <p>{stage === 'capturing' ? 'Preparando la foto…' : 'Esperando a la cámara…'}</p></div>}
        {failed && <div className="chat-camera__notice" role="alert"><Camera aria-hidden="true" />
          <p>{view.error}</p></div>}
      </div>
      {!reviewing && !failed && devices.length > 1 && <label className="chat-camera__selector">Cámara
        <select value={deviceId} disabled={stage !== 'live'} onChange={event => void start(event.target.value)}>
          {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Cámara ${index + 1}`}</option>)}
        </select>
      </label>}
      <footer className="chat-camera__actions">
        <Button type="button" variant="ghost" onClick={() => openPicker(onUpload)}><Image size={16} aria-hidden="true" />Elegir imagen</Button>
        {failed && !view.nativeFallback && <Button type="button" variant="ghost" onClick={() => openPicker(onNativeCapture)}>
          <Camera size={16} aria-hidden="true" />Abrir cámara del sistema</Button>}
        <Button ref={cancel} type="button" variant="outline" onClick={() => reviewing ? void start(deviceId) : close()}>{reviewing ? 'Repetir' : 'Cancelar'}</Button>
        <Button type="button" disabled={waiting} onClick={primary.choose}>{primary.label}</Button>
      </footer>
    </DialogContent>
  </Dialog>;
}

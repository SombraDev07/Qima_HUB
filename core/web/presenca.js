// Sinal de presença: avisa o servidor que a pessoa está usando o HUB, para "online" e tempo de uso (Administração).
// Só sai quando há interação de verdade (mouse, teclado, toque, rolagem) com a aba visível, no máximo uma vez por minuto.
// Aba parada ou tela que se atualiza sozinha não contam. Vai só a chave do sistema aberto: nada do que foi digitado.
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from './shared/api.js';

const INTERVALO = 60_000;
const EVENTOS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];

export function usePresenca() {
  const { pathname } = useLocation();
  const modulo = useRef('hub');
  modulo.current = /^\/m\/([\w-]+)/.exec(pathname)?.[1] || 'hub';

  useEffect(() => {
    let enviado = 0;
    const sinal = () => {
      if (document.hidden || Date.now() - enviado < INTERVALO) return;
      enviado = Date.now();
      // "automatico": o sinal não renova a sessão, que continua caindo por inatividade como antes
      api('/api/presenca', { method: 'POST', body: { modulo: modulo.current }, automatico: true }).catch(() => {});
    };
    const opcoes = { passive: true, capture: true };
    EVENTOS.forEach((e) => window.addEventListener(e, sinal, opcoes));
    return () => EVENTOS.forEach((e) => window.removeEventListener(e, sinal, opcoes));
  }, []);
}

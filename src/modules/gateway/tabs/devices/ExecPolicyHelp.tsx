import { useEffect, useRef, useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const inherit = ['Heredar', 'Usa la regla general o la base del destino, según cuál tenga definido este campo. Si ninguna lo define, OpenClaw usa su valor nativo. Puedes sustituir ese valor en «Predeterminado del destino».'];
const help = {
  destination: {
    title: 'Destino',
    intro: 'Elige la política del equipo donde se ejecutaría el comando. Para elegir dónde ejecuta un agente, usa «Asignación de nodo para exec».',
    options: [
      ['Gateway', 'Edita la política del equipo donde corre Gateway.'],
      ['Un nodo conectado', 'Edita la política de ese equipo. Solo se ofrecen nodos conectados que permiten consultar y guardar su política. Algunos destinos muestran su política en solo lectura.'],
      ['Nodo no disponible', 'El nodo seleccionado dejó de estar disponible. El borrador se conserva hasta que vuelva.'],
    ],
  },
  scope: {
    title: 'Ámbito',
    intro: 'Elige a quién se aplica la regla en este destino. La prioridad se decide por separado para cada campo.',
    options: [
      ['Predeterminado del destino', 'Aquí se configura la base del Gateway o nodo seleccionado. Si dejas un campo en «Heredar» en este ámbito, se usa el valor nativo de ese destino.'],
      ['Todos los agentes (regla general)', 'Tiene prioridad sobre la base para los campos que definas aquí. Cada agente puede tener su propio valor.'],
      ['Un agente concreto', 'La regla se aplica solo a ese agente en este destino. Por ejemplo, Francis puede tener su propio valor de «Preguntar» y heredar «Seguridad».'],
    ],
  },
  security: {
    title: 'Seguridad',
    intro: 'Define qué comandos puede ejecutar el agente. También se aplican los permisos del agente y las restricciones del equipo.',
    options: [
      ['Denegar', 'Bloquea la ejecución de comandos en ese destino.'],
      ['Lista de permitidos', 'Los comandos que coinciden con la lista pueden ejecutarse sin aprobación individual si «Preguntar» lo permite. Los demás se bloquean o requieren tu aprobación.'],
      ['Completo', 'El comando puede ejecutarse aunque esté fuera de la lista. Sigue aplicándose «Preguntar».'],
      inherit,
    ],
  },
  ask: {
    title: 'Preguntar',
    intro: 'Decide cuándo OpenClaw solicita tu aprobación. Las solicitudes que Micelclaw puede gestionar aparecen en sus aprobaciones de ejecución.',
    options: [
      ['Desactivado', 'Omite las solicitudes ordinarias de aprobación. Los comandos que la política bloquea siguen bloqueados.'],
      ['Si no está permitido', 'Con «Lista de permitidos», pide aprobación para los comandos que quedan fuera de la lista.'],
      ['Siempre', 'Pide confirmación incluso si el comando ya está en la lista.'],
      inherit,
    ],
  },
  askFallback: {
    title: 'Alternativa de confirmación',
    intro: 'Se aplica si hacía falta aprobación y no se pudo obtener, por ejemplo, porque nadie pudo responder o venció el plazo. Si pulsas «Denegar», se respeta tu decisión.',
    options: [
      ['Denegar', 'Bloquea el comando.'],
      ['Lista de permitidos', 'Solo deja pasar el comando si coincide con la lista.'],
      ['Completo', 'Deja que decida la política de seguridad activa. Si esa política exige estar en la lista, esa exigencia se mantiene.'],
      inherit,
    ],
  },
  skills: {
    title: 'Permitir automáticamente las CLI de habilidades',
    intro: 'Una CLI es un programa de línea de comandos. Algunas habilidades usan estos programas para hacer su trabajo.',
    options: [
      ['Sí', 'OpenClaw incluye en la lista los ejecutables de habilidades que reconoce en el destino cuando el destino admite esa detección. Estar emparejado o anunciar system.run por sí solo no indica que el nodo reconozca esos ejecutables. «Siempre» sigue pidiendo confirmación.'],
      ['No', 'Desactiva ese permiso automático. Se siguen aplicando la lista de permitidos y las demás reglas.'],
      inherit,
    ],
  },
} satisfies Record<string, { title: string; intro: string; options: string[][] }>;

export type ExecPolicyHelpField = keyof typeof help;

export function ExecPolicyLabel({ field, htmlFor }: { field: ExecPolicyHelpField; htmlFor: string }) {
  const { title, intro, options } = help[field];
  const [mode, setMode] = useState<'hover' | 'pinned' | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function cancelClose() {
    clearTimeout(closeTimer.current);
  }

  function scheduleClose() {
    cancelClose();
    closeTimer.current = setTimeout(() => setMode(current => current === 'hover' ? null : current), 180);
  }

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  return <div className="c05-policy-label">
    <label id={`${htmlFor}-label`} htmlFor={htmlFor}>{title}</label>
    <Popover open={mode !== null} onOpenChange={open => setMode(open ? 'pinned' : null)}>
      <PopoverTrigger asChild>
        <button type="button" className="c05-help-trigger" aria-label={`Ayuda sobre ${title}`}
          onPointerEnter={event => {
            if (event.pointerType !== 'mouse') return;
            cancelClose();
            setMode(current => current ?? 'hover');
          }}
          onPointerLeave={scheduleClose}
          onClick={event => {
            event.preventDefault();
            cancelClose();
            if (mode === 'pinned') {
              setMode(null);
              return;
            }
            pinned.current = true;
            setMode('pinned');
            if (mode === 'hover') content.current?.focus();
          }}>
          <CircleHelp size={15} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent ref={content} tabIndex={-1} align="start" collisionPadding={12} aria-label={title} className="c05-policy-help"
        style={{ width: 'min(24rem, calc(100vw - 24px))', maxHeight: 'var(--radix-popover-content-available-height)', background: 'var(--card)' }}
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose}
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (pinned.current) content.current?.focus();
        }}
        onCloseAutoFocus={event => {
          if (!pinned.current) event.preventDefault();
          pinned.current = false;
        }}>
        <strong>{title}</strong>
        <p>{intro}</p>
        <dl>
          {options.map(([option, description]) => <div key={option}>
            <dt>{option}</dt>
            <dd>{description}</dd>
          </div>)}
        </dl>
        {field === 'askFallback' && <p className="c05-help-example">
          Por ejemplo, con Francis en «Lista de permitidos», «Si no está permitido», «Denegar» y permiso automático en «No», un comando fuera de la lista se bloquea si vence la solicitud sin respuesta.
        </p>}
      </PopoverContent>
    </Popover>
  </div>;
}

import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  MdClose,
  MdRotateRight,
  MdRotateLeft,
  MdRestartAlt,
  MdImage,
} from "react-icons/md";
import "./FullscreenViewer.scss";

const FullscreenViewer = ({
  fileName,
  imageUrl,
  onClose,
  onRotate,
  isRotating = false,
}) => {
  const containerRef = useRef(null);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, posX: 0, posY: 0 });

  // Restablecer zoom y posición
  const resetZoom = useCallback(() => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  }, []);

  // Manejo de la rueda del ratón (exclusivo para zoomear hacia el puntero)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e) => {
      e.preventDefault();
      e.stopPropagation();

      const zoomFactor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left - rect.width / 2;
      const mouseY = e.clientY - rect.top - rect.height / 2;

      setScale((prevScale) => {
        const nextScale = Math.min(Math.max(prevScale * zoomFactor, 0.25), 25);
        if (nextScale <= 1 && prevScale <= 1) {
          setPosition({ x: 0, y: 0 });
          return nextScale;
        }

        setPosition((prevPos) => {
          const ratio = nextScale / prevScale;
          const newX = mouseX - (mouseX - prevPos.x) * ratio;
          const newY = mouseY - (mouseY - prevPos.y) * ratio;
          return {
            x: nextScale <= 1 ? 0 : newX,
            y: nextScale <= 1 ? 0 : newY,
          };
        });

        return nextScale;
      });
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  // Atajos de teclado: Esc para salir, R para rotar, 0 para reset zoom
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (!isRotating && onRotate) {
          onRotate(e.shiftKey ? -90 : 90);
        }
      } else if (e.key === "0") {
        e.preventDefault();
        resetZoom();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, onRotate, isRotating, resetZoom]);

  // Arrastre con el ratón para desplazar la imagen cuando se hace zoom
  const handleMouseDown = (e) => {
    if (e.button !== 0) return; // solo botón izquierdo
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      posX: position.x,
      posY: position.y,
    };
  };

  const handleMouseMove = (e) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPosition({
      x: dragStartRef.current.posX + dx,
      y: dragStartRef.current.posY + dy,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleDoubleClick = () => {
    if (scale !== 1 || position.x !== 0 || position.y !== 0) {
      resetZoom();
    } else {
      setScale(2.5);
    }
  };

  return (
    <div
      className="fullscreen-image-viewer"
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
    >
      {/* Barra superior de herramientas */}
      <div className="viewer-header">
        <div className="viewer-title">
          <MdImage size={22} className="viewer-icon" />
          <span className="file-name" title={fileName}>
            {fileName}
          </span>
        </div>

        <div className="viewer-center-info">
          <span className="zoom-badge">{Math.round(scale * 100)}%</span>
        </div>

        <div className="viewer-actions">
          <button
            className="viewer-btn"
            onClick={() => onRotate && onRotate(-90)}
            disabled={isRotating}
            title="Rotar 90° a la izquierda (antihorario)"
          >
            <MdRotateLeft size={22} />
            <span>-90°</span>
          </button>

          <button
            className="viewer-btn viewer-btn-primary"
            onClick={() => onRotate && onRotate(90)}
            disabled={isRotating}
            title="Rotar 90° a la derecha (horario) [Tecla R]"
          >
            <MdRotateRight size={22} />
            <span>+90°</span>
          </button>

          <div className="viewer-separator" />

          <button
            className="viewer-btn"
            onClick={resetZoom}
            title="Restablecer zoom a 100% [Tecla 0]"
          >
            <MdRestartAlt size={22} />
          </button>

          <button
            className="viewer-btn viewer-btn-close"
            onClick={onClose}
            title="Cerrar pantalla completa [Esc]"
          >
            <MdClose size={24} />
          </button>
        </div>
      </div>

      {/* Área principal interactiva de la imagen */}
      <div
        ref={containerRef}
        className={`viewer-canvas ${isDragging ? "dragging" : ""} ${scale > 1 ? "can-drag" : ""}`}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={fileName}
            className="fullscreen-img"
            style={{
              transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
            }}
            draggable={false}
          />
        ) : (
          <div className="viewer-empty">Cargando imagen...</div>
        )}
      </div>

      {/* Barra de atajos e instrucciones inferior */}
      <div className="viewer-footer">
        <span>Rueda del ratón: Zoom</span>
        <span className="dot">•</span>
        <span>Arrastrar: Mover foto</span>
        <span className="dot">•</span>
        <span>Doble clic: Restablecer (100%)</span>
        <span className="dot">•</span>
        <span>R: Rotar (+90°)</span>
        <span className="dot">•</span>
        <span>Esc: Cerrar</span>
      </div>
    </div>
  );
};

export default FullscreenViewer;

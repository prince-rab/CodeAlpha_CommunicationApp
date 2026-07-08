/**
 * ConnectHub — Collaborative Whiteboard
 * Real-time synchronized drawing board using Canvas API
 */

export class Whiteboard {
  constructor(canvas, socketManager, roomId, userId) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.socket = socketManager;
    this.roomId = roomId;
    this.userId = userId;

    this.tool = 'pen';
    this.color = '#4F46E5';
    this.brushSize = 4;
    this.isDrawing = false;
    this.lastX = 0;
    this.lastY = 0;

    // Undo history
    this._history = [];
    this._historyIndex = -1;

    // Shape preview
    this._shapeStart = null;
    this._snapshot = null;

    // Text mode
    this._textInput = null;

    this._setupCanvas();
    this._attachEvents();
    this._setupSocketHandlers();
  }

  // ── Canvas Setup ────────────────────────────────────────────

  _setupCanvas() {
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  _resize() {
    const wrapper = this.canvas.parentElement;
    const rect = wrapper.getBoundingClientRect();
    const imageData = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);

    this.canvas.width = rect.width || 600;
    this.canvas.height = rect.height || 400;

    // Restore after resize
    if (imageData.data.some(v => v !== 0)) {
      this.ctx.putImageData(imageData, 0, 0);
    }
    this._setDefaults();
  }

  _setDefaults() {
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
  }

  _getPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;

    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;

    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  }

  // ── Event Handlers ───────────────────────────────────────────

  _attachEvents() {
    const canvas = this.canvas;

    const onStart = (e) => {
      e.preventDefault();
      const pos = this._getPos(e);
      this.isDrawing = true;
      this.lastX = pos.x;
      this.lastY = pos.y;

      if (['rect', 'circle', 'line'].includes(this.tool)) {
        this._snapshot = this.ctx.getImageData(0, 0, canvas.width, canvas.height);
        this._shapeStart = { x: pos.x, y: pos.y };
      }

      if (this.tool === 'text') {
        this._placeTextInput(pos.x, pos.y);
        this.isDrawing = false;
        return;
      }

      if (this.tool === 'pen' || this.tool === 'eraser') {
        this.ctx.beginPath();
        this.ctx.moveTo(pos.x, pos.y);
      }
    };

    const onMove = (e) => {
      e.preventDefault();
      if (!this.isDrawing) return;
      const pos = this._getPos(e);

      if (this.tool === 'pen' || this.tool === 'eraser') {
        this._drawLine(this.lastX, this.lastY, pos.x, pos.y, this.color, this.brushSize, this.tool === 'eraser');
        this.socket.sendWhiteboardDraw(this.roomId, {
          type: 'line',
          x1: this.lastX, y1: this.lastY,
          x2: pos.x, y2: pos.y,
          color: this.color, size: this.brushSize,
          eraser: this.tool === 'eraser'
        });
      } else if (['rect', 'circle', 'line'].includes(this.tool)) {
        this._previewShape(this._shapeStart, pos);
      }

      this.lastX = pos.x;
      this.lastY = pos.y;
    };

    const onEnd = (e) => {
      if (!this.isDrawing) return;
      this.isDrawing = false;
      const pos = this._getPos(e.changedTouches ? { clientX: e.changedTouches[0].clientX, clientY: e.changedTouches[0].clientY } : e);

      if (['rect', 'circle', 'line'].includes(this.tool)) {
        this._commitShape(this._shapeStart, pos);
        this.socket.sendWhiteboardDraw(this.roomId, {
          type: this.tool,
          x1: this._shapeStart.x, y1: this._shapeStart.y,
          x2: pos.x, y2: pos.y,
          color: this.color, size: this.brushSize
        });
        this._shapeStart = null;
        this._snapshot = null;
      }

      this._saveHistory();
    };

    canvas.addEventListener('mousedown', onStart);
    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseup', onEnd);
    canvas.addEventListener('mouseleave', onEnd);
    canvas.addEventListener('touchstart', onStart, { passive: false });
    canvas.addEventListener('touchmove', onMove, { passive: false });
    canvas.addEventListener('touchend', onEnd, { passive: false });
  }

  // ── Drawing Primitives ───────────────────────────────────────

  _drawLine(x1, y1, x2, y2, color, size, eraser = false) {
    this.ctx.save();
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.ctx.lineWidth = size;

    if (eraser) {
      this.ctx.globalCompositeOperation = 'destination-out';
      this.ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      this.ctx.globalCompositeOperation = 'source-over';
      this.ctx.strokeStyle = color;
    }

    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.stroke();
    this.ctx.restore();
  }

  _previewShape(start, end) {
    if (!this._snapshot) return;
    this.ctx.putImageData(this._snapshot, 0, 0);
    this._commitShape(start, end);
  }

  _commitShape(start, end) {
    this.ctx.save();
    this.ctx.strokeStyle = this.color;
    this.ctx.lineWidth = this.brushSize;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.ctx.globalCompositeOperation = 'source-over';
    this.ctx.beginPath();

    if (this.tool === 'rect') {
      this.ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
    } else if (this.tool === 'circle') {
      const rx = Math.abs(end.x - start.x) / 2;
      const ry = Math.abs(end.y - start.y) / 2;
      const cx = start.x + (end.x - start.x) / 2;
      const cy = start.y + (end.y - start.y) / 2;
      this.ctx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
      this.ctx.stroke();
    } else if (this.tool === 'line') {
      this.ctx.moveTo(start.x, start.y);
      this.ctx.lineTo(end.x, end.y);
      this.ctx.stroke();
    }
    this.ctx.restore();
  }

  _placeTextInput(x, y) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = rect.width / this.canvas.width;
    const scaleY = rect.height / this.canvas.height;

    const input = document.createElement('input');
    input.style.cssText = `
      position:fixed;
      left:${rect.left + x * scaleX}px;
      top:${rect.top + y * scaleY}px;
      background:transparent;
      border:1px dashed ${this.color};
      color:${this.color};
      font-size:${this.brushSize * 4}px;
      outline:none;
      min-width:100px;
      padding:2px;
      z-index:1000;
    `;
    document.body.appendChild(input);
    input.focus();
    this._textInput = input;

    input.addEventListener('blur', () => this._commitText(input, x, y));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') { input.remove(); this._textInput = null; }
    });
  }

  _commitText(input, x, y) {
    const text = input.value.trim();
    input.remove();
    this._textInput = null;
    if (!text) return;

    this.ctx.save();
    this.ctx.fillStyle = this.color;
    this.ctx.font = `${this.brushSize * 4}px Inter, sans-serif`;
    this.ctx.fillText(text, x, y);
    this.ctx.restore();

    this.socket.sendWhiteboardDraw(this.roomId, {
      type: 'text',
      x, y, text, color: this.color, size: this.brushSize
    });
    this._saveHistory();
  }

  // ── Remote Events ────────────────────────────────────────────

  _setupSocketHandlers() {
    this.socket.on('whiteboard-draw', ({ eventData }) => {
      this._replayEvent(eventData);
    });

    this.socket.on('whiteboard-clear', () => {
      this.clear(false);
    });

    this.socket.on('whiteboard-sync', ({ events }) => {
      this.clear(false);
      events.forEach(e => this._replayEvent(e.event_data));
    });
  }

  _replayEvent(data) {
    if (!data) return;

    switch (data.type) {
      case 'line':
        this._drawLine(data.x1, data.y1, data.x2, data.y2, data.color, data.size, data.eraser);
        break;
      case 'rect':
        this.ctx.save();
        this.ctx.strokeStyle = data.color;
        this.ctx.lineWidth = data.size;
        this.ctx.strokeRect(data.x1, data.y1, data.x2 - data.x1, data.y2 - data.y1);
        this.ctx.restore();
        break;
      case 'circle': {
        const rx = Math.abs(data.x2 - data.x1) / 2;
        const ry = Math.abs(data.y2 - data.y1) / 2;
        this.ctx.save();
        this.ctx.strokeStyle = data.color;
        this.ctx.lineWidth = data.size;
        this.ctx.beginPath();
        this.ctx.ellipse(data.x1 + rx, data.y1 + ry, rx, ry, 0, 0, 2 * Math.PI);
        this.ctx.stroke();
        this.ctx.restore();
        break;
      }
      case 'text':
        this.ctx.save();
        this.ctx.fillStyle = data.color;
        this.ctx.font = `${data.size * 4}px Inter, sans-serif`;
        this.ctx.fillText(data.text, data.x, data.y);
        this.ctx.restore();
        break;
      case 'clear':
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        break;
    }
  }

  // ── History ──────────────────────────────────────────────────

  _saveHistory() {
    const imageData = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
    this._history = this._history.slice(0, this._historyIndex + 1);
    this._history.push(imageData);
    if (this._history.length > 30) this._history.shift();
    this._historyIndex = this._history.length - 1;
  }

  undo() {
    if (this._historyIndex <= 0) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this._historyIndex = -1;
      return;
    }
    this._historyIndex--;
    this.ctx.putImageData(this._history[this._historyIndex], 0, 0);
  }

  // ── Public Controls ──────────────────────────────────────────

  setTool(tool) {
    this.tool = tool;
    const wrapper = this.canvas.parentElement;
    if (wrapper) wrapper.dataset.tool = tool;
  }

  setColor(color) { this.color = color; }
  setSize(size) { this.brushSize = parseInt(size); }

  clear(broadcast = true) {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this._history = [];
    this._historyIndex = -1;
    if (broadcast) this.socket.sendWhiteboardClear(this.roomId);
  }

  requestSync() {
    this.socket.requestWhiteboardSync(this.roomId);
  }
}

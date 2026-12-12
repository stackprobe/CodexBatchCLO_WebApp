'use strict';

{
  const art = document.querySelector('#hero-art').getContext('2d');
  art.scale(2, 2);
  art.lineJoin = 'round';
  art.lineCap = 'round';

  function shape(path, fill, stroke, width = 1.5) {
    const figure = new Path2D(path);
    if (fill) {
      art.fillStyle = fill;
      art.fill(figure);
    }
    if (stroke) {
      art.strokeStyle = stroke;
      art.lineWidth = width;
      art.stroke(figure);
    }
  }

  function ellipse(x, y, rx, ry, fill) {
    art.beginPath();
    art.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
    art.fillStyle = fill;
    art.fill();
  }

  function box(x, y, width, height, radius, fill, stroke) {
    art.beginPath();
    art.roundRect(x, y, width, height, radius);
    art.fillStyle = fill;
    art.fill();
    if (stroke) {
      art.strokeStyle = stroke;
      art.lineWidth = 1.5;
      art.stroke();
    }
  }

  const outline = '#645287';
  ellipse(252, 119, 132, 105, '#f2ecfa');
  ellipse(232, 227, 164, 13, '#dcd0ef');
  shape('M57 92q13 -2 15 -15q2 13 15 15q-13 2 -15 15q-2 -13 -15 -15Z', '#fffaf3');
  shape('M358 48q13 -2 15 -15q2 13 15 15q-13 2 -15 15q-2 -13 -15 -15Z', '#fffaf3');
  shape('M391 101q8 -1 9 -9q1 8 9 9q-8 1 -9 9q-1 -8 -9 -9Z', '#fdf8ef');
  ellipse(114, 59, 3, 3, '#ae98d2');
  ellipse(408, 134, 3, 3, '#ae98d2');
  ellipse(94, 120, 2, 2, '#b9a3dd');

  box(184, 209, 16, 19, 4, '#756195');
  box(294, 209, 16, 19, 4, '#756195');
  shape('M187 39L207 28Q211 26 219 26H302Q322 26 322 47V207Q322 215 312 219L288 224Z', '#a68cc9', outline, 2);
  box(176, 37, 121, 184, 16, '#cbb7ea', outline);
  box(177, 38, 119, 63, [15, 15, 2, 2], '#e5d7f5');
  box(177, 105, 119, 115, [2, 2, 15, 15], '#d7c2ef');
  shape('M176 102H297L322 92M312 42v156M188 54q0 -7 8 -7h78', null, '#9e84c1');
  box(190, 68, 32, 7, 3.5, '#a58ac9', '#796497');
  box(190, 117, 7, 34, 3.5, '#a58ac9', '#796497');
  art.save();
  art.translate(241, 128);
  art.rotate(.12);
  box(0, 3, 33, 37, 3, '#b69bd6');
  box(0, 0, 32, 36, 3, '#fff7df');
  box(10, -3, 13, 6, 2, '#edbd9f');
  shape('M7 12l2 2 4 -4m-6 12 2 2 4 -4m4 -7h8m-8 10h8', null, '#a1827c');
  art.restore();

  shape('M316 178H374L389 165H331Z', '#efc7aa', '#a4766b');
  shape('M316 178H374V222H316Z', '#edba98', '#a4766b');
  shape('M374 178L389 165V210L374 222Z', '#dba181', '#a4766b');
  shape('M336 178v13l7 -3 8 3v-13l15 -13h-15Z', '#fae2bd');
  shape('M326 207v-9l-3 3m3 -3 3 3m6 6v-9l-3 3m3 -3 3 3', null, '#9d6d62');

  shape('M137 209q2 -24 -18 -37q-7 -5 -13 -1q-8 7 7 21q10 10 17 18', '#81a689', '#698976');
  shape('M139 208q-7 -18 0 -35q6 -15 14 -9q9 5 1 21q-6 11 -10 23', '#9fbc93', '#698976');
  shape('M142 209q11 -28 25 -24q12 4 -1 16q-7 6 -21 11', '#82a989', '#698976');
  shape('M111 175q17 13 26 34m15 -40q-8 16 -12 37m26 -16q-11 5 -20 18', null, '#668b75');
  shape('M66 211q3 -10 32 -10h41q29 0 33 10l-10 11H77Z', '#f8ead6', '#a98686');
  ellipse(93, 203, 8, 9, '#dfa283');
  ellipse(107, 202, 8, 10, '#ecc2a5');
  shape('M65 210q51 7 108 0l-7 12q-2 4 -13 4H85q-11 0 -14 -6Z', '#f8dcc1', '#a98686');
}

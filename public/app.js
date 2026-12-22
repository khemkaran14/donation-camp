(function () {
  'use strict';
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var inr = function (n) { return '₹' + Number(n).toLocaleString('en-IN'); };

  function post(url, data) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) throw new Error(b.error || 'Something went wrong.'); return b; }); });
  }
  function say(el, text, kind) { el.textContent = text || ''; el.className = 'msg' + (kind ? ' ' + kind : ''); }

  // ----- videos: load YouTube only when tapped (fast page, no tracking before consent) -----
  document.querySelectorAll('.video-facade').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var f = document.createElement('iframe');
      f.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(btn.dataset.id) + '?autoplay=1&rel=0';
      f.title = btn.getAttribute('aria-label') || 'Video';
      f.allow = 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen';
      f.allowFullscreen = true;
      btn.replaceWith(f);
    });
  });

  // ----- donations -----
  var form = $('#donate-form');
  var custom = $('#custom-amount');
  var btn = $('#donate-btn');
  var msg = $('#donate-msg');
  var amount = 500;

  function setAmount(a) { amount = a; btn.textContent = a >= 10 ? 'Donate ' + inr(a) : 'Donate'; }
  form.querySelectorAll('.amt').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!b.dataset.amount) { custom.focus(); return; }
      form.querySelectorAll('.amt').forEach(function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      custom.value = '';
      setAmount(Number(b.dataset.amount));
      say(msg, '');
    });
  });
  custom.addEventListener('input', function () {
    form.querySelectorAll('.amt').forEach(function (x) { x.classList.remove('active'); });
    setAmount(Math.round(Number(custom.value) || 0));
  });

  // Links like /?amount=20#donate (from WhatsApp, ads) open with that amount chosen.
  var preset = Math.round(Number(new URLSearchParams(location.search).get('amount')));
  if (preset >= 10 && preset <= 500000) {
    var match = form.querySelector('.amt[data-amount="' + preset + '"]');
    if (match) match.click(); else { custom.value = preset; custom.dispatchEvent(new Event('input')); }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!(amount >= 10)) return say(msg, 'Please choose or enter an amount of at least ₹10.', 'error');
    var pan = form.elements["pan"].value.trim();
    if (pan && !/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/.test(pan)) return say(msg, 'Please check your PAN (format ABCDE1234F) or leave it empty.', 'error');
    if (!window.Razorpay) return say(msg, 'The payment window could not load. Please check your internet and refresh the page.', 'error');

    var donor = { amount: amount, name: form.elements["name"].value.trim(), email: form.elements["email"].value.trim(), phone: form.elements["phone"].value.trim(), pan: pan };
    btn.disabled = true;
    say(msg, 'Opening secure payment…');
    post('/api/order', donor).then(function (o) {
      var rzp = new window.Razorpay({
        key: o.keyId,
        order_id: o.orderId,
        amount: o.amount,
        currency: o.currency,
        name: o.name,
        description: 'Donation for shelter and meals',
        prefill: { name: donor.name, email: donor.email, contact: donor.phone },
        theme: { color: '#5a2814' },
        image: location.origin + '/icon-512.png',
        handler: function (r) {
          say(msg, 'Confirming your donation…');
          post('/api/verify', r).then(function (v) {
            form.hidden = true;
            $('#thanks-text').textContent = 'We have received your donation of ' + inr(v.amount || amount) + (v.receiptNo ? '. Receipt No. ' + v.receiptNo : '') + '. Payment ID: ' + v.paymentId + '. Your support gives a rescued animal shelter and a full meal.';
            if (v.receiptUrl) {
              $('#receipt-pdf').href = v.receiptPdf;
              $('#receipt-view').href = v.receiptUrl;
              $('#receipt-links').hidden = false;
              $('#receipt-note').textContent = v.emailedTo ? 'A copy of the receipt is on its way to ' + v.emailedTo + '.' : 'Please download your receipt now and keep it for your records.';
            }
            $('#thanks').hidden = false;
            $('#donate').scrollIntoView();
          }).catch(function (err) { say(msg, err.message, 'error'); }).then(function () { btn.disabled = false; });
        },
        modal: { ondismiss: function () { btn.disabled = false; say(msg, 'Payment was cancelled. You can try again any time.'); } }
      });
      rzp.on('payment.failed', function (r) { say(msg, (r.error && r.error.description) || 'Payment failed. Please try again.', 'error'); });
      rzp.open();
      say(msg, '');
    }).catch(function (err) { btn.disabled = false; say(msg, err.message, 'error'); });
  });

  // ----- testimonials -----
  var list = $('#testimonials');
  function render(rows) {
    list.textContent = '';
    if (!rows.length) {
      var p = document.createElement('p'); p.className = 'empty';
      p.textContent = 'No messages yet. Be the first to share what this seva means to you.';
      return list.appendChild(p);
    }
    rows.forEach(function (t) {
      var q = document.createElement('blockquote'); q.className = 'quote';
      var p = document.createElement('p'); p.textContent = '“' + t.message + '”';
      var c = document.createElement('cite'); c.textContent = t.name;
      if (t.city) { var s = document.createElement('span'); s.textContent = ', ' + t.city; c.appendChild(s); }
      q.appendChild(p); q.appendChild(c); list.appendChild(q);
    });
  }
  fetch('/api/testimonials').then(function (r) { return r.json(); }).then(render).catch(function () { render([]); });

  var tform = $('#testimonial-form');
  var tmsg = $('#testimonial-msg');
  tform.addEventListener('submit', function (e) {
    e.preventDefault();
    var data = { name: tform.elements["name"].value.trim(), city: tform.elements["city"].value.trim(), message: tform.elements["message"].value.trim(), website: tform.elements["website"].value };
    if (data.name.length < 2 || data.message.length < 10) return say(tmsg, 'Please enter your name and a message of at least 10 characters.', 'error');
    var b = tform.querySelector('button'); b.disabled = true;
    post('/api/testimonials', data).then(function () {
      tform.reset();
      say(tmsg, 'Thank you! Your message will appear here after review.', 'ok');
    }).catch(function (err) { say(tmsg, err.message, 'error'); }).then(function () { b.disabled = false; });
  });
})();

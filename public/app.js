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
  var params = new URLSearchParams(location.search);
  var freq = 'once';
  var amount = 500;
  var LIMITS = { once: [10, 500000], monthly: [50, 15000] };

  function setAmount(a) {
    amount = a;
    var ok = a >= LIMITS[freq][0];
    btn.textContent = freq === 'monthly' ? (ok ? 'Give ' + inr(a) + ' every month' : 'Give monthly') : (ok ? 'Donate ' + inr(a) : 'Donate');
  }
  function group() { return form.querySelector('.amounts[data-freq="' + freq + '"]'); }
  function clearActive() { form.querySelectorAll('.amt').forEach(function (x) { x.classList.remove('active'); }); }

  function setFreq(f) {
    freq = f;
    form.querySelectorAll('.freq-btn').forEach(function (b) {
      var on = b.dataset.freq === f; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on);
    });
    form.querySelectorAll('.amounts').forEach(function (g) { g.hidden = g.dataset.freq !== f; });
    $('#monthly-note').hidden = f !== 'monthly';
    $('#email-req').hidden = f !== 'monthly';
    $('#custom-label').textContent = f === 'monthly' ? 'Or enter any monthly amount (₹)' : 'Or enter any amount (₹)';
    custom.min = LIMITS[f][0]; custom.max = LIMITS[f][1]; custom.value = '';
    $('#donate-fine').textContent = f === 'monthly'
      ? 'From ₹50 to ₹15,000 a month. The first gift is taken today, then on the same date every month.'
      : 'Minimum ₹10. You will get a payment confirmation from Razorpay by email/SMS.';
    clearActive();
    var def = group().querySelector('.amt[data-amount="500"]') || group().querySelector('.amt[data-amount]');
    def.classList.add('active');
    setAmount(Number(def.dataset.amount));
    say(msg, '');
  }
  form.querySelectorAll('.freq-btn').forEach(function (b) { b.addEventListener('click', function () { setFreq(b.dataset.freq); }); });

  form.querySelectorAll('.amt').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!b.dataset.amount) { custom.focus(); return; }
      clearActive();
      b.classList.add('active');
      custom.value = '';
      setAmount(Number(b.dataset.amount));
      say(msg, '');
    });
  });
  custom.addEventListener('input', function () {
    clearActive();
    setAmount(Math.round(Number(custom.value) || 0));
  });

  // Links like /?amount=20#donate or /?monthly=1&amount=250#donate (from WhatsApp, ads) open ready to give.
  if (params.get('monthly') === '1') setFreq('monthly');
  var preset = Math.round(Number(params.get('amount')));
  if (preset >= LIMITS[freq][0] && preset <= LIMITS[freq][1]) {
    var match = group().querySelector('.amt[data-amount="' + preset + '"]');
    if (match) match.click(); else { custom.value = preset; custom.dispatchEvent(new Event('input')); }
  }

  function showThanks(v) {
    form.hidden = true;
    var text = v.monthly
      ? 'Welcome, Parmarth friend! Your first gift of ' + inr(v.amount) + ' has been received, and ' + inr(v.amount) + ' will be given every month from now on.'
      : 'We have received your donation of ' + inr(v.amount || amount) + '.';
    $('#thanks-text').textContent = text + (v.receiptNo ? ' Receipt No. ' + v.receiptNo + '.' : '') + ' Payment ID: ' + v.paymentId + '. Your support gives a rescued animal shelter and a full meal.';
    if (v.receiptUrl) {
      $('#receipt-pdf').href = v.receiptPdf;
      $('#receipt-view').href = v.receiptUrl;
      $('#receipt-links').hidden = false;
      $('#receipt-note').textContent = (v.emailedTo ? 'A copy of the receipt is on its way to ' + v.emailedTo + '.' : 'Please download your receipt now and keep it for your records.')
        + (v.monthly ? ' Each month you will get a new receipt, with a link to stop any time.' : '');
    }
    if (v.manageUrl) { $('#manage-link').href = v.manageUrl; $('#manage-link').hidden = false; }
    $('#thanks').hidden = false;
    $('#donate').scrollIntoView();
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var lim = LIMITS[freq];
    if (!(amount >= lim[0] && amount <= lim[1])) return say(msg, 'Please choose an amount between ' + inr(lim[0]) + ' and ' + inr(lim[1]) + (freq === 'monthly' ? ' a month.' : '.'), 'error');
    var pan = form.elements["pan"].value.trim();
    if (pan && !/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/.test(pan)) return say(msg, 'Please check your PAN (format ABCDE1234F) or leave it empty.', 'error');
    var donor = { amount: amount, name: form.elements["name"].value.trim(), email: form.elements["email"].value.trim(), phone: form.elements["phone"].value.trim(), pan: pan };
    if (freq === 'monthly' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(donor.email)) return say(msg, 'Please enter your email: we send your monthly receipts and the link to stop any time there.', 'error');
    if (!window.Razorpay) return say(msg, 'The payment window could not load. Please check your internet and refresh the page.', 'error');

    var monthly = freq === 'monthly';
    btn.disabled = true;
    say(msg, 'Opening secure payment…');
    post(monthly ? '/api/monthly' : '/api/order', donor).then(function (o) {
      var opts = {
        key: o.keyId,
        name: o.name,
        description: monthly ? 'Monthly donation for shelter and meals' : 'Donation for shelter and meals',
        prefill: { name: donor.name, email: donor.email, contact: donor.phone },
        theme: { color: '#5a2814' },
        image: location.origin + '/icon-512.png',
        handler: function (r) {
          say(msg, 'Confirming your donation…');
          post(monthly ? '/api/verify-monthly' : '/api/verify', r).then(showThanks)
            .catch(function (err) { say(msg, err.message, 'error'); }).then(function () { btn.disabled = false; });
        },
        modal: { ondismiss: function () { btn.disabled = false; say(msg, 'Payment was cancelled. You can try again any time.'); } }
      };
      if (monthly) opts.subscription_id = o.subscriptionId;
      else { opts.order_id = o.orderId; opts.amount = o.amount; opts.currency = o.currency; }
      var rzp = new window.Razorpay(opts);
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

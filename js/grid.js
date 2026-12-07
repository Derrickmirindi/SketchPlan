/* Optical alignment of large left-aligned display type: put the INK (not the box) on the column line. */
(function () {
  var ctx = document.createElement("canvas").getContext("2d");
  function align() {
    document.querySelectorAll(".numeral:not(.center *), .masthead:not(.center)").forEach(function (el) {
      el.style.marginLeft = "0px";
      var cs = getComputedStyle(el), ch = (el.textContent || "").trim().charAt(0);
      if (!ch) return;
      ctx.font = cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
      var abl = ctx.measureText(ch).actualBoundingBoxLeft;
      if (isFinite(abl)) el.style.marginLeft = abl.toFixed(2) + "px";
    });
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(align);
  align();
  var t; window.addEventListener("resize", function () { clearTimeout(t); t = setTimeout(align, 120); });
})();

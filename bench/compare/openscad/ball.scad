module bar() { cylinder(r=9, h=80, center=true, $fn=96); }
difference() {
  rotate_extrude($fn=128) polygon([for (k = [0:256]) [k % 256 == 0 ? 0 : 30*sin(180*k/256), -30*cos(180*k/256)]]);
  bar();
  rotate([0, 90, 0]) bar();
  rotate([90, 0, 0]) bar();
}

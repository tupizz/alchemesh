difference() {
  translate([-60, -40, 0]) cube([120, 80, 6]);
  for (i = [0:99]) translate([-54 + 12*(i%10), -36 + 8*floor(i/10), -2]) cylinder(r=3, h=10, $fn=48);
}

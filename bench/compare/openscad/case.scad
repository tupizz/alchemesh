corners = [[50, 29, 0], [-50, 29, 0], [-50, -29, 0], [50, -29, 0]];
difference() {
  union() {
    difference() {
      translate([-60, -40, 0]) cube([120, 80, 40]);
      translate([-56, -36, 4]) cube([112, 72, 40]);
    }
    for (c = corners) translate(c + [0, 0, 2]) cylinder(r=5, h=32, $fn=48);
  }
  for (c = corners) translate(c + [0, 0, 14]) cylinder(r=1.5, h=24, $fn=48);
  for (i = [0:11]) translate([-46 + 8*i, -44, 12]) cube([4, 9, 20]);
}

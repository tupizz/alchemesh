/* Leaves out the tables that unwind the stack. INSERT keeps the layout of the linker for the rest.
   The start files of a static program look for their own piece of the table, which is empty. */
SECTIONS
{
  /DISCARD/ :
  {
    *(EXCLUDE_FILE(*crtbegin*.o *crtend*.o) .eh_frame)
    *(.gcc_except_table .gcc_except_table.*)
  }
}
INSERT AFTER .text;

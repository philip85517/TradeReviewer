// @vitest-environment jsdom
import { render, screen, fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SelectPopover } from './select-popover';
it('commits keyboard selection and cancels a draft', () => {
 const change = vi.fn();
 render(<SelectPopover id="version" label="版本范围" value="latest" onChange={change} options={[{value:'latest',label:'最近版本'},{value:'all',label:'全部版本'}]}/>);
 const trigger = screen.getByRole('combobox', {name:'版本范围'});
 fireEvent.keyDown(trigger,{key:'Enter'}); fireEvent.keyDown(trigger,{key:'ArrowDown'}); fireEvent.keyDown(trigger,{key:'Escape'});
 expect(change).not.toHaveBeenCalled();
 fireEvent.keyDown(trigger,{key:'Enter'}); fireEvent.keyDown(trigger,{key:'ArrowDown'}); fireEvent.keyDown(trigger,{key:'Enter'});
 expect(change).toHaveBeenCalledWith('all');
});
it('fits the available space below when the space above is larger', () => {
 Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
 render(<SelectPopover id="fit" label="尺寸" value="a" onChange={() => {}} options={[{value:'a',label:'一'}]}/>);
 const trigger = screen.getByRole('combobox', {name:'尺寸'});
 vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({left:10,right:110,top:550,bottom:586,width:100,height:36,x:10,y:550,toJSON:()=>({})});
 fireEvent.click(trigger);
 const menu = screen.getByRole('listbox', {name:'尺寸'});
 expect(parseFloat(menu.style.top) + parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(800 - 8);
 fireEvent.keyDown(trigger,{key:'Escape'});
 vi.mocked(trigger.getBoundingClientRect).mockReturnValue({left:10,right:110,top:700,bottom:736,width:100,height:36,x:10,y:700,toJSON:()=>({})});
 fireEvent.click(trigger);
 const above = screen.getByRole('listbox', {name:'尺寸'});
 expect(above.style.top).toBe('');
 expect(above.style.bottom).toBe('104px');
});
it('starts on the first enabled option when the value is absent', () => {
 const change = vi.fn();
 render(<SelectPopover id="disabled" label="禁用" value="" onChange={change} options={[{value:'a',label:'不可选',disabled:true},{value:'b',label:'可选'}]}/>);
 const trigger = screen.getByRole('combobox', {name:'禁用'});
 fireEvent.keyDown(trigger,{key:'Enter'}); fireEvent.keyDown(trigger,{key:'Enter'});
 expect(change).toHaveBeenCalledWith('b');
});
